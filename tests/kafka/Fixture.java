// Disposable Kafka only. Never packaged with the Go application.
import java.time.Duration;
import java.util.*;
import org.apache.kafka.clients.admin.*;
import org.apache.kafka.clients.consumer.*;
import org.apache.kafka.clients.producer.*;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.acl.*;
import org.apache.kafka.common.resource.*;
import org.apache.kafka.common.serialization.*;

class Fixture {
    static final String ORDERS = "orders.test";
    static final String STOCK = "stock.test";
    static final String ACTIVE = "billing-test";
    static final String HISTORY = "warehouse-test";

    static AclBinding describe(String principal, ResourceType type, String name) {
        return new AclBinding(new ResourcePattern(type, name, PatternType.LITERAL),
            new AccessControlEntry("User:" + principal, "*", AclOperation.DESCRIBE, AclPermissionType.ALLOW));
    }

    static KafkaConsumer<byte[], byte[]> member(String address, String group, String topic, String protocol) {
        var cfg = new Properties();
        cfg.put("bootstrap.servers", address);
        cfg.put("group.id", group);
        cfg.put("group.protocol", protocol);
        cfg.put("client.id", group + "-01");
        cfg.put("enable.auto.commit", "false");
        cfg.put("auto.offset.reset", "latest");
        var c = new KafkaConsumer<>(cfg, new ByteArrayDeserializer(), new ByteArrayDeserializer());
        c.subscribe(List.of(topic));
        while (c.assignment().isEmpty()) c.poll(Duration.ofMillis(200));
        c.pause(c.assignment());
        c.commitSync(Map.of(new TopicPartition(topic, 0), new OffsetAndMetadata(2)));
        return c;
    }

    public static void main(String[] args) throws Exception {
        if (!args[0].matches("127\\.0\\.0\\.1:[0-9]+")) throw new IllegalArgumentException();
        String address = args[0];
        var cfg = new Properties();
        cfg.put("bootstrap.servers", address);
        cfg.put("default.api.timeout.ms", "45000");
        try (var admin = Admin.create(cfg)) {
            admin.createTopics(List.of(new NewTopic(ORDERS, 2, (short)1), new NewTopic(STOCK, 1, (short)1),
                new NewTopic("empty.test", 1, (short)1))).all().get();
            try (var producer = new KafkaProducer<>(cfg, new StringSerializer(), new StringSerializer())) {
                for (int i = 0; i < 9; i++) producer.send(new ProducerRecord<>(ORDERS, 0, null, "synthetic-" + i)).get();
                for (int i = 0; i < 4; i++) {
                    producer.send(new ProducerRecord<>(ORDERS, 1, null, "synthetic")).get();
                    producer.send(new ProducerRecord<>(STOCK, 0, null, "synthetic")).get();
                }
            }
            admin.alterConsumerGroupOffsets(HISTORY, Map.of(
                new TopicPartition(ORDERS, 0), new OffsetAndMetadata(0),
                new TopicPartition(ORDERS, 1), new OffsetAndMetadata(4))).all().get();
            admin.createAcls(List.of(
                describe("viewer", ResourceType.TOPIC, "*"),
                describe("viewer", ResourceType.GROUP, "*"),
                describe("limited", ResourceType.TOPIC, ORDERS),
                describe("limited", ResourceType.GROUP, ACTIVE))).all().get();
        }
        try (var active = member(address, ACTIVE, ORDERS, "classic");
             var modern = member(address, "stock-reader", STOCK, "consumer")) {
            System.out.println("FIXTURE_READY");
            while (true) {
                active.poll(Duration.ofMillis(250));
                modern.poll(Duration.ofMillis(250));
            }
        }
    }
}
