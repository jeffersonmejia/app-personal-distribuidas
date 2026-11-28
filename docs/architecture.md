# General Architecture

HealOps combines a Rust backend, React client, and optional ML inference. The laboratory runs Auth with Quarkus and Products and Orders with Spring Boot. PostgreSQL keeps their data separate.

```mermaid
flowchart LR
    Operator[Operator] --> Client[React clients]
    Client --> HealOps[HealOps API · Rust]
    Model[ML model · optional] -. inference .-> HealOps
    HealOps --> Lab[Laboratory · Quarkus and Spring Boot]
    Lab --> DB[(PostgreSQL · separate databases)]

    classDef user fill:#E0F2FE,stroke:#0284C7,color:#0C4A6E,stroke-width:2px
    classDef core fill:#DCFCE7,stroke:#16A34A,color:#14532D,stroke-width:2px
    classDef model fill:#FEF3C7,stroke:#D97706,color:#78350F,stroke-width:2px
    classDef data fill:#F3E8FF,stroke:#9333EA,color:#581C87,stroke-width:2px
    class Operator,Client user
    class HealOps,Lab core
    class Model model
    class DB data
```
