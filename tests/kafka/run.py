"""Pinned, loopback-only Kafka integration fixture. Uses no external broker settings."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess as sp
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "rc"
KAFKA = CACHE / "kafka_2.13-4.2.2"
PORTS = ["PLAINTEXT", "CONTROLLER", "SSL", "SASL_SSL"]
DIGEST = "acb9961f7ec72f5ff1544afdfbcca39030f2c9ca0d80e8466cf961bd83ae2030bafc28d2577f3f1a099b39c06e6252b8886c1eaf6477f2a2aca8be8b68c0b25e"


def install():
    CACHE.mkdir(exist_ok=True, parents=True)
    archive = CACHE / (KAFKA.name + ".tgz")
    if not archive.exists():
        for mirror in ("downloads.apache.org", "archive.apache.org/dist"):
            url = f"https://{mirror}/kafka/4.2.2/{archive.name}"
            if sp.call(["curl", "-fsSL", "--retry", "2", url, "-o", str(archive)]) == 0:
                break
    if hashlib.sha512(archive.read_bytes()).hexdigest() != DIGEST:
        raise RuntimeError("Kafka SHA-512 mismatch")
    if not (KAFKA / "bin/kafka-storage.sh").exists():
        sp.run(["tar", "-xzf", archive, "-C", CACHE], check=True)


def allocate():
    with_sockets = [socket.socket() for _ in PORTS]
    try:
        for s in with_sockets:
            s.bind(("127.0.0.1", 0))
        return dict(zip(PORTS, [f"127.0.0.1:{s.getsockname()[1]}" for s in with_sockets]))
    finally:
        for s in with_sockets:
            s.close()


def wait_for(proc, check, name):
    for _ in range(180):
        if proc.poll() is not None:
            raise RuntimeError(f"{name} stopped unexpectedly")
        if check():
            return
        time.sleep(.5)
    raise TimeoutError(name)


def stop(proc):
    if proc and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(12)
        except sp.TimeoutExpired:
            proc.kill()
            proc.wait()


def expected_rows(cli):
    rows = {}
    for line in cli.splitlines():
        parts = line.split()
        if not parts or parts[0] == "GROUP":
            continue
        group, topic, partition, offset, end, lag, member = parts[:7]
        rows.setdefault(topic + "/" + group, []).append([
            partition, "Unassigned" if member == "-" else member,
            "No commit" if offset == "-" else offset, end, "No commit" if lag == "-" else lag])
    assert sum(map(len, rows.values())) == 5
    return {k: sorted(v) for k, v in rows.items()}


def audit(log):
    traffic = (log / "kafka-request.log").read_text()
    keys = set(re.findall(r'"clientId":"topictrail-readonly","requestApiKeyName":"([A-Z_]+)"', traffic))
    required = {"METADATA", "LIST_GROUPS", "DESCRIBE_GROUPS", "CONSUMER_GROUP_DESCRIBE",
                "OFFSET_FETCH", "LIST_OFFSETS"}
    allowed = required | {"API_VERSIONS", "FIND_COORDINATOR", "SASL_AUTHENTICATE", "SASL_HANDSHAKE"}
    if not required <= keys <= allowed:
        raise AssertionError(f"Unexpected or incomplete broker request log: {keys}")
    print("Observed TopicTrail request types:", sorted(keys), flush=True)


def run(work):
    ports = allocate()
    host = ports["PLAINTEXT"]
    password = secrets.token_hex(16)
    log = work / "logs"
    log.mkdir()
    env = {key: os.environ[key] for key in ("PATH", "JAVA_HOME", "LANG") if key in os.environ}
    env.update(HOME=str(work), LOG_DIR=str(log), KAFKA_HEAP_OPTS="-Xms256m -Xmx512m",
               KAFKA_OPTS=f"-Djava.io.tmpdir={work} -Duser.home={work}")
    config = work / "server.properties"
    store, ca = work / "test.p12", work / "ca.pem"
    def tool(name):
        return str(KAFKA / "bin" / ("kafka-" + name + ".sh"))

    def call(*args, **kw):
        return sp.run(args, cwd=work, env=env, check=True, timeout=80, **kw)

    call("keytool", "-genkeypair", "-keystore", store, "-storetype", "PKCS12",
         "-alias", "test", "-storepass", password, "-keyalg", "RSA", "-validity", "2",
         "-dname", "CN=TopicTrail Test", "-ext", "SAN=ip:127.0.0.1")
    call("keytool", "-exportcert", "-alias", "test", "-keystore", store, "-rfc",
         "-storepass", password, "-file", ca)
    listeners = [f"{name}://{addr}" for name, addr in ports.items()]
    config.write_text(f"""process.roles=broker,controller
node.id=1
controller.quorum.bootstrap.servers={ports['CONTROLLER']}
controller.listener.names=CONTROLLER
listener.security.protocol.map=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,SSL:SSL,SASL_SSL:SASL_SSL
listeners={','.join(listeners)}
advertised.listeners={','.join(l for l in listeners if not l.startswith('CONTROLLER'))}
inter.broker.listener.name=PLAINTEXT
log.dirs={work}/data
offsets.topic.replication.factor=1
offsets.topic.num.partitions=1
transaction.state.log.replication.factor=1
transaction.state.log.min.isr=1
group.initial.rebalance.delay.ms=0
auto.create.topics.enable=false
authorizer.class.name=org.apache.kafka.metadata.authorizer.StandardAuthorizer
super.users=User:ANONYMOUS
ssl.keystore.location={store}
ssl.keystore.type=PKCS12
ssl.keystore.password={password}
ssl.key.password={password}
sasl.enabled.mechanisms=PLAIN,SCRAM-SHA-256,SCRAM-SHA-512
listener.name.sasl_ssl.plain.sasl.jaas.config=org.apache.kafka.common.security.plain.PlainLoginModule required user_viewer="{password}" user_limited="{password}" user_blind="{password}";
listener.name.sasl_ssl.scram-sha-256.sasl.jaas.config=org.apache.kafka.common.security.scram.ScramLoginModule required;
listener.name.sasl_ssl.scram-sha-512.sasl.jaas.config=org.apache.kafka.common.security.scram.ScramLoginModule required;
""")
    logging = work / "logging.yaml"
    logging.write_text((KAFKA / "config/log4j2.yaml").read_text().replace(
        "name: kafka.request.logger\n        level: WARN", "name: kafka.request.logger\n        level: DEBUG"))
    cid = base64.urlsafe_b64encode(uuid.uuid4().bytes).decode().rstrip("=")
    call(tool("storage"), "format", "--standalone", "-t", cid, "-c", config,
         "--add-scram", f"SCRAM-SHA-256=[name=viewer,password={password}]",
         "--add-scram", f"SCRAM-SHA-512=[name=viewer,password={password}]", stdout=sp.DEVNULL)
    broker = fixture = None
    try:
        with (work / "broker.log").open("w") as out:
            broker = sp.Popen([tool("server-start"), config], cwd=work, stdout=out, stderr=sp.STDOUT,
                              env=dict(env, KAFKA_LOG4J_OPTS=f"-Dlog4j2.configurationFile=file:{logging}"))
        wait_for(broker, lambda: "Kafka Server started" in (log / "server.log").read_text(errors="ignore")
                 if (log / "server.log").exists() else False, "Kafka")
        call("javac", "-proc:none", "-cp", f"{KAFKA}/libs/*", "-d", work, ROOT / "tests/kafka/Fixture.java")
        with (work / "fixture.log").open("w") as out:
            fixture = sp.Popen(["java", "-cp", f"{work}:{KAFKA}/libs/*", "Fixture", host],
                               cwd=work, env=env, stdout=out, stderr=sp.STDOUT)
        wait_for(fixture, lambda: "FIXTURE_READY" in (work / "fixture.log").read_text(), "fixture")
        print("Disposable broker ready", host, flush=True)
        def cli(*opts):
            return call(tool("consumer-groups"), "--bootstrap-server", host, "--describe", "--all-groups",
                        *opts, stdout=sp.PIPE, text=True).stdout
        before = cli()
        members = cli("--members", "--verbose")
        print(before, members, flush=True)
        if "--fixture" in sys.argv:
            input("Stop test broker with Enter...")
            return
        # Browser checks receive only ephemeral, generated fixture settings.
        node_env = dict(os.environ, TT_ADDRESS=host, TT_TLS=ports["SSL"], TT_SASL=ports["SASL_SSL"],
                        TT_CA=ca.read_text(), TT_TEST_PASSWORD=password, TMPDIR=str(CACHE),
                        TT_ROWS=json.dumps(expected_rows(before)), TT_WORK=str(work))
        sp.run(["go", "test", "-run", "^TestDisposableBroker$", "-count=1", "."],
               cwd=ROOT, env=dict(os.environ, TT_ADDRESS=host), check=True, timeout=120)
        checks = sp.Popen(["node", "tests/live.mjs"], cwd=ROOT, env=node_env)
        try:
            wait_for(checks, lambda: (work / "checked").exists(), "browser")
            after = cli()
            assert sorted(after.splitlines()) == sorted(before.splitlines()), "Offsets or memberships changed"
            assert sorted(cli("--members", "--verbose").splitlines()) == sorted(members.splitlines())
            audit(log)
            stop(fixture)
            stop(broker)
            (work / "offline").touch()
            if checks.wait(55) != 0:
                raise RuntimeError("Browser checks failed")
        finally:
            stop(checks)
    except Exception:
        for filename in ("fixture.log", "broker.log"):
            path = work / filename
            if path.exists():
                print(path.read_text()[-1800:].replace(password, "[redacted]"), file=sys.stderr)
        raise
    finally:
        stop(fixture)
        stop(broker)


if __name__ == "__main__":
    install()
    with tempfile.TemporaryDirectory(prefix="broker-", dir=CACHE) as directory:
        run(Path(directory))
