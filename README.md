# TopicTrail

Created by [**Vasyl Skliarov**](https://github.com/vasylskliarov) · [LinkedIn](https://www.linkedin.com/in/skliarov/) · [X](https://x.com/VasylSkliarov) · [Dev email](mailto:skliarov.dev@gmail.com)

A portable, read-only Kafka explorer for topics, consumer groups, and active partition assignments.

**Status:** project setup. There is no runnable build yet.

## First milestone

Build a local web demo backed by synthetic data. Search for a topic, see its consumer groups, and distinguish visible active assignments from stored offsets. The demo must eventually run from a single executable with no Kafka broker or developer tools installed.

Development instructions and acceptance criteria are in [CODEX_TASK.md](CODEX_TASK.md). Test against disposable brokers only; use of a managed device or a company Kafka cluster requires the organization's approval.
