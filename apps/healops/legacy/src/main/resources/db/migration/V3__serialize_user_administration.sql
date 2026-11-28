CREATE TABLE aiops.user_admin_mutation_guard (
    id SMALLINT PRIMARY KEY CHECK (id = 1)
);

INSERT INTO aiops.user_admin_mutation_guard (id) VALUES (1);
