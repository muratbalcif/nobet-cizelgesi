# F2-02 Solver V1 contract plan

1. Compare current Python input/output behavior with ADR-004 and the checked-in JSON Schemas; define common synthetic vectors and deterministic error codes.
2. Strengthen the shared V1 schemas and add TypeScript runtime validation using the shared schemas.
3. Add Python runtime validation against the same schema files and make the worker return the complete identity envelope.
4. Run the exact shared vectors in both runtimes, then API unit/contract, Python, integration/build and web regression checks as applicable.

Compatibility: retain the existing solver algorithm and V1 field names; reject extra/absent fields according to schema. No Prisma migration is needed.
