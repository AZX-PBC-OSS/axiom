# `digest`

Computes the lowercase hexadecimal SHA-256 digest binding a list of covered field values, their field IDs, and a schema version. Signature verification rules compare this result with `signature_ref.dataHash` to detect tampering.

- **Signature:** `digest(coveredTargets: list, schemaVersion: integer) -> string`
- **When an operand is undetermined:** Returns `UNKNOWN` or `DEFERRED` if any covered value or the schema version is omitted or undetermined (`UNKNOWN` takes precedence over `DEFERRED`). Raises `ENGINE_ERROR` if a covered array target has unresolved row identities.
- **Errors raised:** `ENGINE_ERROR` for an empty target list, an undeclared field path, or a non-positive schema version. `SIGNATURE_COVERAGE` at compile time when the target list does not match the signature field's `covers` list or the version is not `context.schema_version`.
- **Normative clauses:** `EXPR-15.1.6`, `EXPR-6.1.10`, `CANON-4.1.1`

Pass a list literal of declared field paths in the exact order bound by the signature. Because field IDs, target order, and schema version are included in the hash input, changing any value, target order, or schema version produces a different digest. Context roots cannot be covered.

## Arguments

| Argument | Type | Description |
| --- | --- | --- |
| `coveredTargets` | List literal of declared field paths | Fields bound by the signature, in order |
| `schemaVersion` | `integer` | Schema version for the binding (use `context.schema_version` in verifier rules) |

In a signature verification rule, write `digest([...], context.schema_version) == f_signature.dataHash`. See [Signature capture](../../authoring/signature-capture.md) for the complete `signature_ref` setup. The examples below store the expected digest in a plain string field for clarity.

## Examples

### Stored digest matches the covered value

The stored string equals the SHA-256 binding for `f_a: "Ada"` at schema version `1`:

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

### Missing covered value returns `UNKNOWN`

When `f_a` is omitted, the digest cannot be computed, so the rule evaluates to `UNKNOWN`:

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

- [All built-in functions](./README.md)
- [Signature capture](../../authoring/signature-capture.md) (field setup, `covers`, and verifier rule)
- [Diagnostics catalog](../diagnostics.md)
- [Normative specification](../../../spec/semantics/expr-v1.md)
