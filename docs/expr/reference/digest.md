# `digest`

Returns the lowercase hexadecimal SHA-256 binding a `signature_ref` carries: the covered values,
their declared identities and one schema version. The sanctioned verifier compares it with the
value's `dataHash`, so a rule recomputes the binding instead of trusting the record.

- **Signature:** `digest(coveredTargets: list, schemaVersion: integer) -> string`
- **When an operand is undetermined:** An absent or undetermined covered value, or an absent
  version, makes the digest undetermined; `UNKNOWN` wins over `DEFERRED`. A covered target whose
  row identity cannot be resolved raises `ENGINE_ERROR` rather than answering a digest no verifier
  could reproduce.
- **Errors raised:** `ENGINE_ERROR` for an empty target list, a target that is not a declared
  field path, or a schema version that is not a positive integer. `SIGNATURE_COVERAGE` at compile
  time when the list differs from the signature field's `covers` list, or the version is not
  `context.schema_version`.
- **Normative clauses:** `EXPR-15.1.6`, `EXPR-6.1.10`, `CANON-4.1.1`

The target list is a list literal of declared fields, in the order the signature binds them. The
identity of each target is part of the binding, so two fields holding the same value produce two
different digests. A value, the target order or the schema version that changes produces another
digest. `digest` covers declared fields; a context root is not one.

## Arguments

| Argument | Type | Meaning |
| --- | --- | --- |
| `coveredTargets` | a list literal of declared field paths | the fields the signature binds, in the order it binds them |
| `schemaVersion` | `integer` | the schema version the binding is computed at; `context.schema_version` in a verifier rule |

Write the comparison as `digest([...], context.schema_version) == f_signature.dataHash`; the
[signature capture page](../../authoring/signature-capture.md) gives the whole rule and the
`signature_ref` envelope. The examples below hold the stored digest in a string field so the
comparison is visible without that envelope.

## Examples

### A stored digest matches the covered value

The stored string is the digest `f_a` produces at schema version 1. The rule passes because the
record carries the binding the value implies:

```axiom-schema
{
  "schema": {
    "schemaId": "s_digest_match",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "string", "control": "text" },
      { "fieldId": "f_digest", "primitive": "string", "control": "text" }
    ],
    "messages": {
      "validate.digest": { "en": "The digest does not match the covered value." }
    },
    "rules": [
      {
        "ruleId": "r_digest",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.digest",
        "expr": "f_digest == digest([f_a], context.schema_version)"
      }
    ]
  },
  "input": {
    "values": {
      "f_a": "Ada",
      "f_digest": "0ae2c3507fbf47f58325f16b5fc16ade3b9d7606d86f597f8ffde2bcc2ab2d56"
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "PASS", "rules": { "r_digest": "PASS" } }
}
```

### One changed value no longer matches

The stored digest is the one `Ada` produced. The same digest over `Grace` is another string, so the
rule fails:

```axiom-schema
{
  "schema": {
    "schemaId": "s_digest_tampered",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "string", "control": "text" },
      { "fieldId": "f_digest", "primitive": "string", "control": "text" }
    ],
    "messages": {
      "validate.digest": { "en": "The digest does not match the covered value." }
    },
    "rules": [
      {
        "ruleId": "r_digest",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.digest",
        "expr": "f_digest == digest([f_a], context.schema_version)"
      }
    ]
  },
  "input": {
    "values": {
      "f_a": "Grace",
      "f_digest": "0ae2c3507fbf47f58325f16b5fc16ade3b9d7606d86f597f8ffde2bcc2ab2d56"
    }
  },
  "env": { "tier": "server" },
  "expect": { "status": "FAIL", "rules": { "r_digest": "FAIL" } }
}
```

### An unread covered value leaves the digest undecided

An absent `f_a` is not an empty string: the digest cannot be computed from a value the record does
not hold, and the rule answers `UNKNOWN` rather than `FAIL`:

```axiom-schema
{
  "schema": {
    "schemaId": "s_digest_unknown",
    "schemaVersion": 1,
    "exprVersion": 1,
    "fields": [
      { "fieldId": "f_a", "primitive": "string", "control": "text" },
      { "fieldId": "f_digest", "primitive": "string", "control": "text" }
    ],
    "messages": {
      "validate.digest": { "en": "The digest does not match the covered value." }
    },
    "rules": [
      {
        "ruleId": "r_digest",
        "kind": "validate",
        "scope": "record",
        "severity": "block",
        "evaluateOn": "client",
        "messageKey": "validate.digest",
        "expr": "f_digest == digest([f_a], context.schema_version)"
      }
    ]
  },
  "input": { "values": { "f_digest": "0ae2c3507fbf47f58325f16b5fc16ade3b9d7606d86f597f8ffde2bcc2ab2d56" } },
  "env": { "tier": "server" },
  "expect": { "status": "UNKNOWN", "rules": { "r_digest": "UNKNOWN" } }
}
```

## See also

- [Every built-in](./README.md)
- [Signature capture](../../authoring/signature-capture.md), the field, its mandatory `covers` and
  the verifier rule
- [The diagnostics catalogue](../diagnostics.md)
- [The normative specification](../../../spec/semantics/expr-v1.md)
