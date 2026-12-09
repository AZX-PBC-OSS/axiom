# Axiom Expr v1 — Normative Semantics

**Status:** Normative. **Applies to:** every compiled artifact whose `exprVersion` is `1`.

This document is the normative definition of the Axiom expression language. An implementation that
passes the conformance corpus in `spec/corpus/` and follows every clause marked with a stable
`EXPR-` identifier below is a conforming Expr v1 implementation. The key words MUST, MUST NOT,
REQUIRED, SHALL, SHOULD, SHOULD NOT, MAY and OPTIONAL are to be interpreted as described in RFC 2119.

Every clause carries a stable identifier of the form `[EXPR-x.y.z]`. Identifiers are permanent: a
clause may be added, but an identifier MUST NOT be reused for different semantics. A semantic change
MUST raise `exprVersion` (see `EXPR-1.1.4`).

## 1. Scope, versioning and conformance

[EXPR-1.1.1] Expr v1 is the closed expression language for form rules, checks and computed values.
One grammar, one type system and one outcome model apply everywhere; there is no host-specific
dialect.

[EXPR-1.1.2] An implementation MUST be a pure function of (compiled expression, record, context,
environment). It MUST NOT read a clock, a random source, the locale, the host locale database, or
any mutable global. Time and randomness enter only as supplied values.

[EXPR-1.1.3] An implementation MUST NOT use dynamic code evaluation (`eval`, `Function`) to execute
an expression. Expressions are interpreted over the closed AST defined here.

[EXPR-1.1.4] A change that alters the result of any previously valid expression for any previously
valid input is a semantic change and MUST be published as `exprVersion: 2`. Within v1 only additive
changes are permitted: new built-ins and new diagnostic codes. An implementation MUST retain a v1
evaluator while v1 artifacts remain in retention.

[EXPR-1.1.5] Compile-time refusal MUST be preferred to runtime failure. Where an expression can be
proved invalid before evaluation (unknown identifier, type mismatch, money arithmetic, unsupported
pattern, cost budget), the compiler MUST reject it and MUST NOT defer the failure to evaluation.

## 2. Lexical grammar

[EXPR-2.1.1] Input is a sequence of Unicode scalar values encoded as UTF-8. Whitespace (space, tab,
carriage return, line feed) separates tokens and is otherwise insignificant.

[EXPR-2.1.2] An identifier begins with `[A-Za-z_]` and continues with `[A-Za-z0-9_]`. Identifiers are
case-sensitive. The keywords `and`, `or`, `not`, `if`, `in`, `null`, `true`, `false`, `decimal`, `date`,
`instant` and `money` are reserved and MUST NOT be used as identifiers. `UNKNOWN` and `DEFERRED` are
not keywords and are not source-level values: they are runtime sentinels (`EXPR-5.1.7`), so `UNKNOWN`
in source text parses as an identifier and is refused as an `UNKNOWN_IDENTIFIER` unless a field or
context root happens to have that name. No source expression can produce a sentinel; only a missing or
withheld input does.

[EXPR-2.1.3] A string literal is delimited by `'` or `"` and supports the escapes `\\`, `\'`, `\"`,
`\n`, `\r`, `\t` and `\u{XXXX}` (one to six hexadecimal digits denoting a Unicode scalar value). An
unterminated literal, an unknown escape, or a lone surrogate escape is a syntax error. The two
delimiters denote the same value and are interchangeable everywhere a string appears; `'` inside a
double-quoted literal and `"` inside a single-quoted one are ordinary characters, and every escape
in the set is accepted in either form. The single-quoted form exists so an expression written inside
a JSON document needs no escaping (`"'other' in f_kinds"`), and an unterminated literal's diagnostic
names the delimiter it opened.

[EXPR-2.1.4] A literal declares its domain; the domain is never inferred from the value's spelling.
The untyped forms are an integer literal `-?[0-9]+` (`integer`), a decimal literal `-?[0-9]+.[0-9]+`
(`decimal`), a string literal (`string`), and `true`/`false`/`null` (`boolean`/`null`). Any other
literal is written with its domain name and its wire spelling:

```text
typedLiteral = ( "decimal" | "date" | "instant" ) STRING
             | "money" STRING STRING
             | "money" "{" "minor" ":" STRING "," "currency" ":" STRING "," "scale" ":" INT "}" ;
```

The three money member names are written as quoted JSON keys (`"minor"`, `"currency"`, `"scale"`).

`decimal "1.5"` is a decimal, while `"1.5"` is text; `date "2026-01-31"`,
`instant "2026-01-31T00:00:00.000Z"`, `money "10.50" "AUD"` and
`money { "minor": "1050", "currency": "AUD", "scale": 2 }` are the remaining scalar and money
literals (`EXPR-12.1.7`). A typed literal's spelling MUST already be canonical, except that a money
literal's amount states its scale by its fraction-digit count (`EXPR-12.1.7`); a non-canonical
`decimal` spelling (`decimal "1.50"`) or an impossible value (`date "2026-02-30"`) is a syntax
error. There is no exponent form and no leading `+`. `01` is a syntax error. A numeric literal MUST be
within the bounds of `EXPR-11.1.2`.

[EXPR-2.1.5] The operator tokens are `??`, `==`, `!=`, `<>`, `<=`, `>=`, `<`, `>`, `=`, `&&`, `||`, `!`,
`+`, `-`, `*`, `**`, `^`, `/`, `%`, `//`, `?`, `(`, `)`, `,`, `:`, `.` and `[` `]`. The spellings
`<>` and `=` are `!=` and `==`, `===` and `!==` are `==` and `!=`, `&&`, `||` and `!` are
`and`, `or` and `not`, `None` and `nil` are `null`, and `**` and `^` are `pow(a, b)`. `c ? a : b` is `if(c, a, b)`. `/` is a
canonical operator, not an alias: it has its own typing and evaluation rules (`EXPR-11.1.5`).
`:=`, `=>`, `&` and `undefined` are not Expr v1 spellings and MUST be reported as syntax errors
with a suggestion naming the intended spelling.

[EXPR-2.1.6] An expression has no comment: a `#` line comment and a `/* … */` block comment are
both syntax errors, because an expression is stored as an AST and the AST carries no comment, so
a note would disappear at the first structural rewrite. The refusal MUST name where the note
belongs: the field's or rule's `descriptionKey`, a message in the catalogue, or a comment in the
YAML authoring file, where `#` is a real comment because the file format has one. `//` remains
the integer-division operator, never a comment.

## 3. Grammar

[EXPR-3.1.1] The language is defined by the following EBNF. Terminals in capitals are as defined in
section 2; `{ x }` means zero or more repetitions and `[ x ]` means optional.

```text
expression   = conditional ;
conditional  = coalesce [ "?" expression ":" expression ] ;
coalesce     = disjunction { "??" disjunction } ;
disjunction  = conjunction { ( "or" | "||" ) conjunction } ;
conjunction  = comparison { ( "and" | "&&" ) comparison } ;
comparison   = additive { comparisonOp additive } ;
comparisonOp = "==" | "=" | "!=" | "<>" | "<" | "<=" | ">" | ">=" | "in" ;
additive     = multiplicative { ( "+" | "-" ) multiplicative } ;
multiplicative = power { ( "*" | "%" | "//" | "/" ) power } ;
power        = unary [ ( "**" | "^" ) power ] ;
unary        = "not" unary | "!" unary | "-" unary | primary ;
arguments    = expression { "," expression } ;
primary      = INT | DEC | STRING | "true" | "false" | "null" | typedLiteral
             | "if" "(" expression "," expression "," expression ")"
             | call | path | list | "(" expression ")"
             | comprehension ;
call         = CALLABLE "(" [ arguments ] ")" { "." IDENT } ;
path         = [ "$" ] IDENT { "." IDENT } ;
list         = "[" [ expression { "," expression } ] "]" ;
comprehension = binder "in" expression ":" expression [ "if" expression ] ;
binder       = IDENT ;
typedLiteral = ( "decimal" | "date" | "instant" ) STRING
             | "money" STRING STRING
             | "money" "{" "minor" ":" STRING "," "currency" ":" STRING "," "scale" ":" INT "}" ;
```

`CALLABLE` is the operator-name set of `EXPR-7.1.1` other than the infix comparison and arithmetic
spellings. A trailing `.name` on a call is sugar for `member(call, "name")` (`EXPR-7.1.5`), so
`lookup(t, [k]).col` is an expression the closed AST carries as a call; a member of a path is still
one path (`a.b`), and `(a + b)` has no call to apply the postfix to.

The grammar above is published as `spec/grammar/expr-v1.ebnf`, with one production per line and
one production per callable built-in. `test/dsl/grammar-lock.test.ts` compares that file with the
`BUILTIN_OPERATORS` and `COMPARISON_OPERATORS` registries and with the type checker's arity table,
so the published grammar and the parser cannot disagree about a name or a width.

`not` is a unary operator at the same level as unary `-` (`EXPR-4.1.1`), so it binds tighter than
`*`, `+`, comparison and the connectives: `not a == b` parses as `(not a) == b`.

[EXPR-3.1.2] A comprehension node MUST appear only as the argument of a built-in that folds or produces a list
(`sum`, `count_where`, `count_distinct`, `min`, `max`, `avg`, `median`, `first`, `last`,
`mode`, `all`, `any`, `map`, `filter`, `is_unique`). `$it`, `$i`, `$prev` and `$next` are implicit
binders of the enclosing comprehension and are not declared. Using a comprehension elsewhere, or
declaring a binder that shadows an outer binder, is a syntax error.

[EXPR-3.1.3] Indexing is not part of Expr v1. `xs[0]` is a syntax error, and the compiler MUST report
it with the supported alternative: a comprehension binder (`$it`, `$i`, `$prev`, `$next`) for element
and neighbour access, and `len`/aggregates for whole-list questions. The closed compiled AST has no
index node, so nothing the grammar accepts can be unrepresentable.

[EXPR-3.1.4] The source budget is stated once, in `EXPR-17.1.1`: 4000 tokens, at most 32 levels of
nesting, and at most 4000 compiled AST nodes. Exceeding any of them is a compile error
(`COST_BUDGET_EXCEEDED`). A token count bounds the source before parsing; the node count bounds the
artifact the parser produced, because two spellings of one expression need not have the same token
count but must have the same node count.

[EXPR-3.1.5] A compiled `path` MUST keep the `$` sigil of an implicit binder, so `$it.amount` and a
context root named `it` are two different paths rather than two spellings of one. The sigil is part of
the canonical path text: dropping it would make one compiled artifact mean two things in the same
scope, which no evaluation order can repair.

## 4. Precedence and associativity

[EXPR-4.1.1] Precedence from highest to lowest is: member access and call; unary `-`, `not` and `!`;
`**` and `^`; `*`, `/`, `%` and `//`; `+` and `-`; comparison and `in`; `and` and `&&`; `or`
and `||`; `??`; the ternary `? :`. Parentheses override precedence.

[EXPR-4.1.2] `+`, `-`, `*`, `/`, `%`, `//`, `and`, `or` and `??` associate to the left, so
`a / b * c` is `(a / b) * c` and `a / b / c` is `(a / b) / c`. `**` and the ternary `? :`
associate to the right: `2 ** 3 ** 2` is `2 ** (3 ** 2)`, and `a ? b : c ? d : e` is
`a ? b : (c ? d : e)`. A comparison
chain of two or more operators at one level is the left-to-right conjunction of its adjacent pairs:
`a < b <= c > d` is `(a < b) and (b <= c) and (c > d)`. The middle operand is written once in the
source and appears twice in the tree; the language is pure and total, so the repetition is
unobservable. `in` is not chainable: `x in ys in zs` is a syntax error naming the explicit
conjunction, because chaining a membership test states nothing.

[EXPR-4.1.3] `not` binds tighter than comparisons: `not a == b` parses as `(not a) == b`. Authors
MUST use `not (a == b)` for the negated comparison.

[EXPR-4.1.4] `if(c, a, b)` is a syntactic form, not a function value. It MUST NOT be curried,
partially applied, or passed by name.

## 5. Value domains and canonical forms

[EXPR-5.1.1] The value domains are `string`, `boolean`, `integer`, `decimal`, `money`, `date`,
`instant`, `media_ref`, `signature_ref`, `record`, `array`, `null`, plus the two undetermined sentinels
`UNKNOWN` and `DEFERRED`. The sentinels are runtime values only: no source literal denotes one, and an
implementation MUST NOT accept a string or an object that merely looks like one (`EXPR-5.1.7`).

[EXPR-5.1.2] `integer` is a mathematical integer in the closed range `-(2^53 - 1) .. (2^53 - 1)`.
A JSON number with a fractional part or outside that range is never an `integer`.

[EXPR-5.1.3] `decimal` is an exact base-10 number. Its canonical wire form is a decimal string as
specified in `EXPR-11.1.3`; an implementation MUST NOT carry a decimal as a binary float at any
point.

[EXPR-5.1.4] `money` is the record `{ minor, currency, scale }` where `minor` is a canonical integer
string, `currency` is three upper-case ASCII letters, and `scale` is an integer `0..6`. Two money
values are comparable only when both `currency` and `scale` match.

[EXPR-5.1.5] `date` is a civil date with no time and no zone, canonically `YYYY-MM-DD`. A record
date is always supplied by the host as the local civil date; an implementation MUST NOT derive it
from an instant.

[EXPR-5.1.6] `instant` is a UTC point in time canonically spelled `YYYY-MM-DDTHH:mm:ss.sssZ` with
exactly three fractional digits.

[EXPR-5.1.7] `null`, absent, `UNKNOWN` and `DEFERRED` are four distinct states. `null` is an
explicitly authored empty value. Absent means the key is not present. `UNKNOWN` and `DEFERRED` are
frozen singleton sentinels, never strings, never `null`, and never equal to each other.

[EXPR-5.1.8] `UNKNOWN` means the value cannot be computed on this device: a required local reading is
missing or unreadable. `DEFERRED` means the value is computed elsewhere: the input was redacted for
this device, or the rule is server-tier.

[EXPR-5.1.9] When both `UNKNOWN` and `DEFERRED` are possible for the same computation, `UNKNOWN` wins;
an implementation MUST NOT report `DEFERRED` for a computation that is genuinely undetermined
locally.

[EXPR-5.1.10] Equality between values of different domains is `false`, never a coercion. Only
`integer` and `decimal` compare numerically across domains, and only after the integer is widened
exactly to a decimal. The two sentinels are not values of any domain: an operand that is `UNKNOWN` or
`DEFERRED` propagates (`EXPR-8.1.7`) instead of being compared and answered `false`.

[EXPR-5.1.11] Every `literal` node carries the domain of its value (`domain`), and a compiled artifact
MUST NOT contain a literal without one. The compiled form of the string `"1.5"` and of the decimal
`1.5` are two nodes differing only in `domain`, because both values are the same JSON text
(`EXPR-5.1.3`); without the tag, one artifact could mean two things after a round trip. A `null`
literal declares `domain: "null"`, and a value that is `null` at evaluation time has the domain `null`
whichever primitive its field declares: `null` is the empty value, not a value of the field's domain.

[EXPR-5.1.12] `null` is the empty value, so an operation on it has no operand to work with. Every
construct that applies an operation to a value lifts a `null` operand to `UNKNOWN` (`EXPR-8.1.7`)
rather than substituting `0`, `""` or `false`: the arithmetic operators and unary `-` (`EXPR-6.1.4`),
the ordering operators (`EXPR-6.1.3`), `and`, `or`, `not` and `if` when a `null` operand reaches
their condition (`EXPR-8.1.2`, `EXPR-8.1.3`, `EXPR-8.1.4`, `EXPR-9.1.2`), the value aggregates
(`EXPR-10.2.3`), the value built-ins of section 7.2, and the key, input and as-of operands a dataset
built-in resolves with (`EXPR-15.1.2`, `EXPR-15.1.3`). The constructs that answer a `null` operand
directly are the exceptions, and each states its own rule: equality compares it (`EXPR-6.1.3`), `??`
replaces it (`EXPR-9.1.3`), `present`, `absent` and `is_relevant` answer from presence metadata
(`EXPR-9.1.4`, `EXPR-9.1.5`, `EXPR-9.1.6`), and `empty` confirms it (`EXPR-7.2.3`). A construct that
cannot tell an empty value from a decided one MUST fail closed, so `not (f_reading + 1 > 5)` is
`UNKNOWN` — never `PASS` and never `ENGINE_ERROR` — when `f_reading` is `null`.

## 6. Static typing

[EXPR-6.1.1] Every expression has exactly one static type, checked at compile time against the
declared record and context. A type error is a compile error (`TYPE_MISMATCH`) that names the
offending segment and the expected and actual types.

[EXPR-6.1.2] `and`, `or` and `not` accept `boolean` operands and return `boolean`. A non-boolean
operand is a type error; there is no truthiness coercion and no implicit `null` to `false`.

[EXPR-6.1.3] `==` and `!=` accept operands of the same domain (or `integer` with `decimal`) and
return `boolean`. `null` compares equal only to `null`. Ordering operators accept `integer`,
`decimal`, `string` (code-point order), `date`, `instant`, and same-currency same-scale `money`, and
return `boolean`.

[EXPR-6.1.4] `+` accepts `integer`/`decimal` pairs and returns the widened numeric type; with two
`string` operands it returns the concatenation. `%` and `//` accept only `integer` operands and
return `integer`, under the floor pair of `EXPR-11.1.7`. `-`, `*` and `/` accept numeric operands and return
the widened numeric type or `decimal`. `+` and `-` also accept money, quantity or duration operands
of one spelling and return that spelling (`EXPR-12.1.3`). `*` and `/` propagate a unit and a
unit-less number scales a measured value, by the matrix of `EXPR-11.1.14`: `money * number`,
`money / number`, `quantity * number` and `duration * number` keep the measured domain, while
`money * money`, `quantity * quantity`, `number / money` and `number / quantity` are refused
because the result names no unit. A money value is a
`money<C, S>` type whose parameters are the currency and scale, each a literal or `unknown`.

[EXPR-6.1.5] `in` requires a list as its right operand and returns `boolean`. `contains(s, part)` is
the text substring test and returns `boolean`; list membership is `in`, which names the value first.
`is_unique(list)`, `is_unique(list, key)`, `is_unique(list, [k1, k2])` and `is_unique(x in xs: key)`
return `boolean`.

[EXPR-6.1.6] `if(cond, a, b)` requires a `boolean` condition and unifies the two branches to a
common type; if the branches cannot be unified the expression is a type error.

[EXPR-6.1.7] `??` requires both operands to unify to a common type and returns that type. A left
operand that can never be `null`, absent, `UNKNOWN` or `DEFERRED` is not an error: the coalesce is
simply inert, and the compiler MAY report it as a lint finding rather than refusing it.

[EXPR-6.1.8] A comprehension binder introduces a type for the loop variable, and the implicit `$i` is
its index. The binder carries its declared `name` and nothing else: the source grammar declares no
index syntax, so `$i` is the only way to name an element's position. The binder is visible only
inside its comprehension's value and predicate expressions.

[EXPR-6.1.9] `len` returns `integer`, and `count_where` and `count_distinct` return `integer`.
`sum` returns `decimal` over a numeric list. `sum` answers by the element type: `list<decimal | integer> -> decimal` and
`list<money<C, S>> -> money<C, S>`; over a quantity or duration list it returns the element type. `min` and `max` return
the element type of their operand. `round`, `round_up`, `round_down` and `round_even` return
`decimal`; `pow` returns its base's domain; `%` and `//` return `integer`.

[EXPR-6.1.10] `digest` returns `string`; `present`, `absent`, `empty`, `is_relevant`, `in_set`,
`has_cap`, `rule_ok`, `no_blocking`, `starts_with`, `ends_with`, `ascii_match`, `is_email`, `is_phone`
and `is_url` return `boolean`; `lookup` and `decide_keys` return a `record` or a list of records as
declared by the referenced table; `lower`, `upper`, `trim`, `to_string` and `money_currency` return
`string`. `rule_ok_in`, `no_blocking_in` and `required_in` return `boolean` and take a quoted step id
(`EXPR-15.1.8`). `civil_date` returns `date` and is the one explicit projection from an instant to
its UTC civil date (`EXPR-13.1.10`).

[EXPR-6.1.11] No operator accepts more than the arity stated in section 7 for its built-in. Arity is
part of the static check.

[EXPR-6.1.12] `to_decimal` and `parse_decimal` return `decimal`; `parse_integer` and `money_scale`
return `integer`; `money_from_minor` returns `money<C, S>` from whichever of its currency and scale
arguments are literals, and `money<unknown, unknown>` otherwise. `parse_integer` and `parse_decimal`
may also produce `null`, which is the empty value of every domain (`EXPR-5.1.11`), so a rule that
needs a number from text supplies its default with `??` rather than relying on a coerced zero.

[EXPR-6.1.14] `between(x, low, high)` is `true` exactly when `low <= x <= high`, inclusive at
both ends, under the ordering of `EXPR-6.1.3`: `integer` with `decimal`, a date, an instant, a
string in code-point order, or money of one currency and scale. An operand outside that one domain
is a `TYPE_MISMATCH` naming both domains. `x` is evaluated once. An `UNKNOWN`, `DEFERRED` or
`null` operand makes the result that sentinel rather than `false` (`EXPR-8.1.7`, `EXPR-5.1.12`), so
an undecided bound never passes a range test.

[EXPR-6.1.13] A value of `money`, `media_ref` or `signature_ref` has the intrinsic members
`spec/semantics/model-v1.md` `[MODEL-2.1.5]`–`[MODEL-2.1.9]` define, typed by their declared domains:
`m.minor` is `decimal`, `m.currency` is `string`, `m.scale` is `integer`, and so on. These members
are part of the value, not declared record fields: `f_fee.currency` is a read of the field that
holds the money, so it names `f_fee` in the report's access projection and never `currency`. Reading
any other member is `UNKNOWN_IDENTIFIER` at compile time.

## 7. Built-ins and typing rules

[EXPR-7.1.1] The closed set of operator and built-in names is exactly: `==`, `!=`, `<`, `<=`, `>`,
`>=`, `+`, `-`, `*`, `/`, `%`, `//`, `len`, `lower`, `upper`, `trim`, `starts_with`, `ends_with`, `contains`,
`ascii_match`, `is_email`, `is_phone`, `is_url`, `in`, `is_unique`, `all`, `any`, `present`, `absent`,
`empty`, `is_relevant`, `between`, `sum`, `count_where`, `count_distinct`, `min`, `max`, `to_decimal`,
`to_string`, `parse_integer`, `parse_decimal`, `round`, `round_up`, `round_down`, `round_even`,
`pow`, `money_minor`, `money_from_minor`, `money_currency`, `money_scale`, `member`, `keys`, `values`, `add_days`,
`add_months`, `days_between`, `months_between`, `add_minutes`, `minutes_between`,
`duration_minutes`, `duration_seconds`, `in_set`, `lookup`,
`decide_keys`, `digest`, `has_cap`, `rule_ok`, `no_blocking`, `rule_ok_in`, `no_blocking_in`,
`required_in`, `abs`, `ceil`, `floor`, `avg`, `median`, `first`, `last`, `replace`, `split`, `join`,
`substring`, `index_of`, `add_years`, `start_of_day`, `civil_date`, `matches`, `map`, `filter`, `mode`, `concat`,
`year`, `month`, `day`, `weekday`, `parse_date`, `parse_instant`, `sort`, `slice`, `distinct`,
`reverse`. An implementation MUST reject any
other name (`UNKNOWN_IDENTIFIER`) and SHOULD offer a bounded edit-distance suggestion.

[EXPR-7.1.2] The typing rules for each name are:

| Name                                          | Signature                                                                       | Result on `UNKNOWN` / `DEFERRED`                       |
| --------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `len(xs)`, `len(s)`                           | `list -> integer`, `string -> integer`                                          | propagates                                             |
| `lower(s)`, `upper(s)`, `trim(s)`             | `string -> string`                                                              | propagates                                             |
| `starts_with(s, p)`, `ends_with(s, p)`        | `string, string -> boolean`                                                     | propagates                                             |
| `is_email(s)`, `is_phone(s)`, `is_url(s)`     | `string -> boolean`                                                             | propagates                                             |
| `empty(x)`                                    | `T -> boolean`                                                                  | see `EXPR-7.2.3`                                       |
| `between(x, low, high)`                       | `T, T, T -> boolean`                                                            | propagates; see `EXPR-6.1.14`                          |
| `to_decimal(x)`                               | `integer \| decimal -> decimal`                                                 | propagates                                             |
| `to_string(x)`                                | `string \| integer \| decimal \| boolean \| date \| instant \| money -> string` | propagates                                             |
| `parse_integer(s)`                            | `string -> integer \| null`                                                     | propagates                                             |
| `parse_decimal(s)`                            | `string -> decimal \| null`                                                     | propagates                                             |
| `contains(xs, v)`, `contains(s, p)`           | `list, T -> boolean`, `string, string -> boolean`                               | propagates                                             |
| `ascii_match(s, p)`                           | `string, string -> boolean`                                                     | propagates                                             |
| `x in xs`                                     | `T, list<T> -> boolean`                                                         | propagates                                             |
| `is_unique(xs)`, `is_unique(xs, key)`         | `list<T> -> boolean`, `list<T>, path -> boolean`                                | propagates                                             |
| `all(xs)`, `any(xs)`                          | `list<boolean> -> boolean`                                                      | see `EXPR-10.2.3`                                      |
| `present(p)`, `absent(p)`                     | `path -> boolean`                                                               | never undetermined; see `EXPR-9.1.4`                   |
| `is_relevant(p)`                              | `path -> boolean`                                                               | `false` when access hides it                           |
| `sum(xs)`                                     | `list<decimal \| integer> -> decimal`                                           | see `EXPR-10.2.2`                                      |
| `sum(xs)`                                     | `list<decimal \| integer> -> decimal`, `list<money<C,S>> -> money<C,S>`         | see `EXPR-10.2.2`, `EXPR-7.2.13`                       |
| `count_where(x in xs: pred)`                  | `integer`                                                                       | see `EXPR-10.2.3`                                      |
| `count_distinct(xs)`                          | `list<T> -> integer`                                                            | see `EXPR-10.2.5`                                      |
| `min(xs)`, `max(xs)`                          | `list<T> -> T`                                                                  | see `EXPR-10.2.2`                                      |
| `member(record, "name")`                      | `record, string -> T`                                                           | propagates; see `EXPR-7.1.5`                           |
| `keys(record)`                                | `record -> list<string>`                                                        | propagates; see `EXPR-7.1.7`                           |
| `values(record)`                              | `record -> list<T>`                                                             | propagates; see `EXPR-7.1.8`                           |
| `round(x, places)`                            | `decimal, integer -> decimal`                                                   | propagates                                             |
| `round_up(x, places)`                         | `decimal, integer -> decimal`                                                   | propagates                                             |
| `round_down(x, places)`                       | `decimal, integer -> decimal`                                                   | propagates                                             |
| `round_even(x, places)`                       | `decimal, integer -> decimal`                                                   | propagates                                             |
| `pow(x, y)`                                   | `integer, integer -> integer` when `y >= 0`; otherwise `decimal`                | propagates; see `EXPR-11.1.8`                          |
| `money_minor(m)`                              | `money -> decimal`                                                              | propagates                                             |
| `money_currency(m)`                           | `money -> string`                                                               | propagates                                             |
| `money_scale(m)`                              | `money -> integer`                                                              | propagates                                             |
| `money_from_minor(x, c, s, mode)`             | `decimal \| integer, string, integer, mode -> money<C, S>`                      | propagates                                             |
| `add_days(d, n)`                              | `date, integer -> date`                                                         | propagates                                             |
| `add_months(d, n)`                            | `date, integer -> date`                                                         | propagates                                             |
| `add_minutes(t, n)`                           | `instant, integer -> instant`                                                   | propagates; see `EXPR-13.1.8`                          |
| `days_between(a, b)`                          | `date, date -> integer`                                                         | propagates                                             |
| `months_between(a, b)`                        | `date, date -> integer`                                                         | propagates                                             |
| `minutes_between(a, b)`                       | `instant, instant -> integer`                                                   | propagates                                             |
| `duration_minutes(d)`                         | `duration -> integer`                                                           | propagates                                             |
| `duration_seconds(d)`                         | `duration -> integer`                                                           | propagates                                             |
| `in_set(table, v, asOf?)`                     | `table, T, date? -> boolean`                                                    | propagates                                             |
| `lookup(table, keys, asOf?)`                  | `table, list, date? -> record \| list<record>`                                  | propagates; shape set by the hit policy, `EXPR-15.1.3` |
| `decide_keys(table, keys, asOf?)`             | `table, list, date? -> record \| list<record>`                                  | propagates; shape set by the hit policy, `EXPR-15.1.3` |
| `digest(coveredTargets, schemaVersion)`       | `list, integer -> string`                                                       | propagates                                             |
| `has_cap(name)`                               | `string -> boolean`                                                             | `false` when the environment is absent                 |
| `rule_ok(ruleId)`                             | `string -> boolean`                                                             | propagates                                             |
| `no_blocking(kind)`                           | `string -> boolean`                                                             | `false` when a `block`-severity result blocks          |
| `rule_ok_in(stepId)`                          | `string -> boolean`                                                             | see `EXPR-15.1.8`                                      |
| `no_blocking_in(stepId)`                      | `string -> boolean`                                                             | see `EXPR-15.1.8`                                      |
| `required_in(stepId)`                         | `string -> boolean`                                                             | see `EXPR-15.1.8`                                      |
| `abs(x)`                                      | `integer -> integer`, `decimal -> decimal`, `money<C,S> -> money<C,S>`          | propagates; see `EXPR-11.1.11`                         |
| `ceil(x)`, `floor(x)`                         | `decimal -> integer`                                                            | propagates; see `EXPR-11.1.12`                         |
| `avg(xs)`                                     | `list<integer \| decimal> -> decimal`                                           | see `EXPR-10.2.7`                                      |
| `median(xs)`                                  | `list<integer \| decimal> -> decimal`                                           | see `EXPR-10.2.8`                                      |
| `first(xs)`, `last(xs)`                       | `list<T> -> T \| null`                                                          | see `EXPR-10.2.9`, `EXPR-10.2.10`                      |
| `replace(s, find, with)`                      | `string, string, string -> string`                                              | propagates; see `EXPR-14.1.7`                          |
| `split(s, separator)`                         | `string, string -> list<string>`                                                | propagates; see `EXPR-14.1.8`                          |
| `substring(s, start, length)`                 | `string, integer, integer -> string`                                            | propagates; see `EXPR-14.1.9`                          |
| `index_of(s, find)`                           | `string, string -> integer`                                                     | propagates; see `EXPR-14.1.10`                         |
| `join(xs, separator)`                         | `list<string>, string -> string`                                                | propagates; see `EXPR-14.1.11`                         |
| `matches(s, pattern, flags?)`                 | `string, string, string? -> boolean`                                            | propagates; see `EXPR-14.1.12` to `EXPR-14.1.14`       |
| `add_years(d, n)`                             | `date, integer -> date`                                                         | propagates; see `EXPR-13.1.9`                          |
| `start_of_day(t)`                             | `instant -> instant`                                                            | propagates; see `EXPR-13.1.10`                         |
| `civil_date(t)`                               | `instant -> date`                                                               | propagates; see `EXPR-13.1.10`                         |
| `map(x in xs: expr)`                          | `list<T>` from the projection; optional `if pred`                               | see `EXPR-10.2.11`                                     |
| `filter(x in xs: pred)`                       | `list<T>` (the operand's)                                                       | see `EXPR-10.2.12`                                     |
| `mode(xs)`                                    | `list<T> -> T \| null`                                                          | see `EXPR-10.2.13`                                     |
| `concat(a, b, ...rest)`                       | `string, string, string... -> string` (2 to 32)                                 | propagates; see `EXPR-14.1.15`                         |
| `year(d)`, `month(d)`, `day(d)`, `weekday(d)` | `date -> integer`                                                               | see `EXPR-13.1.12`                                     |
| `parse_date(s)`                               | `string -> date \| null`                                                        | propagates; see `EXPR-13.1.13`                         |
| `parse_instant(s)`                            | `string -> instant \| null`                                                     | propagates; see `EXPR-13.1.14`                         |
| `sort(xs)`                                    | `list<T> -> list<T>`, `T` orderable                                             | see `EXPR-10.2.14`                                     |
| `slice(xs, start, count)`                     | `list<T>, integer, integer -> list<T>`                                          | see `EXPR-10.2.15`                                     |
| `distinct(xs)`                                | `list<T> -> list<T>`, `T` primitive                                             | see `EXPR-10.2.16`                                     |
| `reverse(xs)`                                 | `list<T> -> list<T>`                                                            | see `EXPR-10.2.17`                                     |

[EXPR-7.1.3] `in` is an infix operator and not a callable built-in: `x in xs` is its only form, and
`in(x, xs)` is an `UNKNOWN_IDENTIFIER`. A table name passed to `in_set`, `lookup` or `decide_keys`
MUST resolve to a declared dataset of the matching kind at compile time.

[EXPR-7.1.5] `member(record, "name")` reads one member of a record an expression produced; the source
form `lookup(t, keys).col` is sugar for it, so the closed AST carries one call node either way. The
member is type-checked against the record's declared members, and a list is refused with the repair
that names a comprehension projection.

[EXPR-7.1.7] `keys(record)` returns `list<string>`: the record's declared members in declaration
order. The operand MUST be a _closed_ record — a declared `record` field, an array row, a row a
comprehension binds, or a `lookup`/`decide_keys` result. A record-typed context root is open
(`CTX-1.2.1`) and MUST be refused with `TYPE_MISMATCH`, naming the expression that produced the
open type. A declared member the record omitted is still a key; an `UNKNOWN` or `DEFERRED`
operand propagates, and the empty value `null` is undecided (`EXPR-5.1.12`).

[EXPR-7.1.8] `values(record)` returns `list<T>`, where `T` is the common type (`EXPR-6.1.6`) of
the record's declared members in declaration order. Members MUST share one type: `integer` and
`decimal` unify to `decimal`, money and quantity members must agree on their declared parameters,
and a record whose members have no common type is refused with `TYPE_MISMATCH`. A member the record
omitted contributes no value, because absence is not a value; the result is never partial in a
sentinel sense — an `UNKNOWN`, `DEFERRED` or `null` operand propagates as for `keys`.

[EXPR-7.1.6] A built-in name MAY be deprecated within Expr v1 without removing it. A document that
writes the name MUST still compile, and the compiler MUST report a `DEPRECATED_BUILTIN` warning that
names the name and the source form to write instead; a warning is not a refusal and MUST NOT change
the artifact. A runtime MUST keep answering the name while a v1 artifact that uses it remains in
retention, and the generated diagnostics and reference pages MUST mark it. Removing the name is a
semantic change and requires `exprVersion: 2` (`EXPR-1.1.4`); the v1 evaluator then keeps answering
it, and the v2 compiler may refuse it.

[EXPR-7.1.4] `has_cap` never grants authorisation. It reports a non-authz capability flag supplied
by the environment, and an implementation MUST NOT infer access from it.

## 7.2 Value predicates, casts and money accessors

The built-ins in this section transform or test a value rather than answering a question about the
record. They follow the null and sentinel rules `EXPR-5.1.12` and `EXPR-8.1.7` restate, and each one
is total over its declared operand domain: no text, however malformed, makes one raise.

[EXPR-7.2.1] A built-in in this section that consumes a value propagates an undetermined operand
unchanged, with `UNKNOWN` winning over `DEFERRED` (`EXPR-5.1.9`), and lifts a `null` operand to
`UNKNOWN` (`EXPR-5.1.12`). `empty(x)` is the one exception: it answers the emptiness question rather
than lifting (`EXPR-7.2.3`), so a `null` operand is `true` in either form. An operand that is a path
answers absence from presence metadata and content from the value the path holds: an undetermined or
unreadable path returns `UNKNOWN` and a redacted path returns `DEFERRED`, because a value this device
cannot read is never confirmed empty.

[EXPR-7.2.2] `trim(s)` removes every leading and trailing ASCII whitespace character — space
(`U+0020`), tab (`U+0009`), line feed (`U+000A`), vertical tab (`U+000B`), form feed (`U+000C`) and
carriage return (`U+000D`) — and returns the remaining text unchanged. Every other code point,
including `U+00A0` and the Unicode space separators, is data and MUST be preserved, so the result
never depends on a Unicode table, a host locale or `Intl`.

[EXPR-7.2.3] `empty(x)` is `true` exactly when its operand has no content: an explicit `null`, empty
text `""`, an empty list `[]`, or a path that is genuinely absent (`EXPR-9.1.5`). It is `false` for
`0`, `false` and every other value that is there. A zero and a false are values an author recorded,
and answering `true` for them would erase an authored `0` just as surely as answering `false` for
`""` erased blank text. A path operand answers absence from presence metadata and content from the
value it holds, and MUST NOT answer `true` for one that is masked, hidden, stored `write_only`,
redacted or unreadable; those states answer as `EXPR-7.2.1` states. Any other operand is decided by
the value it produced: absence reaching it through `if` or `??` is no value at all and is `true` for
the same reason, an undetermined operand propagates (`EXPR-8.1.7`), and `len(x) == 0` is the
text-and-list spelling that now agrees with `empty`.

[EXPR-7.2.4] `is_email(s)` is `true` exactly when `s` is printable ASCII text of at most 254
characters with one `@` that is neither the first nor the last character, a local part of at most 64
characters drawn from letters, digits, `.` and the RFC 5322 `atext` characters that neither starts nor
ends with `.` nor contains `..`, and a domain of at least two dot-separated labels of at most 63
characters each, drawn from letters, digits and interior hyphens, whose last label is at least two
letters. A quoted local part, a comment and an address literal are outside the contract. The
predicate validates a form input; it does not prove deliverability. It MUST evaluate in time linear
in the length of `s`, with no backtracking pattern.

[EXPR-7.2.5] `is_phone(s)` is `true` exactly when `s` is a `+` followed by 1 to 15 ASCII digits of
which the first is `1`–`9`. A space, a hyphen, a parenthesis, a national trunk prefix, a leading
zero, a Unicode digit and a longer number are all outside E.164 and answer `false`. A control that
accepts a typed number formats it before storing it, so the stored value has exactly one spelling.

[EXPR-7.2.6] `is_url(s)` is `true` exactly when `s` is at most 2048 printable ASCII characters,
begins with `http://` or `https://`, and has an authority of one or more dot-separated labels drawn
from letters, digits and interior hyphens, with an optional port of at most five ASCII digits whose
value is `1`–`65535`. User-info (`@`), any other scheme, a non-ASCII character, a space and a longer
text answer `false`. It MUST evaluate in time linear in the length of `s`. It is a shape test for a
form input, not an authorisation for an outbound request: it accepts loopback, private and link-local
authorities, so a host that fetches the value MUST apply its own scheme and host policy after
resolution rather than treating this predicate as a fetch allowlist.

[EXPR-7.2.7] `to_decimal(x)` widens an `integer` or `decimal` operand to `decimal` exactly
(`EXPR-5.1.3`). It is a cast within the numeric domains and MUST NOT parse text; text, money, a
record and a list are a compile error (`EXPR-7.1.2`).

[EXPR-7.2.8] `to_string(x)` renders a scalar as its canonical text: a `string` unchanged, a `boolean`
as `true` or `false`, an `integer` as canonical integer text (`EXPR-5.1.2`), a `decimal`, `date` or
`instant` unchanged because its canonical wire form is already that text (`MODEL-2.1.4`,
`MODEL-2.1.6`, `MODEL-2.1.7`), and money as its amount at its declared scale with no currency
symbol, grouping or trailing zeros beyond the scale — the same text a control shows. The currency
code is read with `money_currency` when the text needs it. A record and a list are not scalars and
are a compile error.

[EXPR-7.2.9] `parse_integer(s)` returns the `integer` that `s` spells in canonical integer text — an
optional `-`, then `0` or a non-zero digit followed by digits, within the range of `EXPR-5.1.2` — and
`null` otherwise. A leading zero, a `+`, `-0`, a fraction, a surrounding space, empty text and an
out-of-range value are `null`, never an error, and no other spelling is normalised into a value.

[EXPR-7.2.10] `parse_decimal(s)` returns the `decimal` that `s` spells in canonical decimal text
within the 34-digit budget (`EXPR-11.1.1`, `EXPR-11.1.3`), and `null` otherwise. A non-canonical
spelling is a miss rather than text to normalise (`MODEL-7.1.2`), and no text raises.

[EXPR-7.2.11] `money_currency(m)` returns the three-letter currency code of a money value
(`EXPR-5.1.4`).

[EXPR-7.2.12] `money_scale(m)` returns the integer scale of a money value. Comparison and addition of
two money values require both currency and scale to match (`EXPR-12.1.3`), so a rule that combines
amounts from different sources reads the scale before trusting a total.

[EXPR-7.2.13] `sum(xs)` over money returns the exact sum of a non-empty list of money values that
share one currency and one scale, accumulated in minor units (`EXPR-12.1.1`), and its result is
`money<C, S>`. The element type decides the result, so a numeric list still answers `decimal`
(`EXPR-6.1.9`). A list whose values differ in currency or scale is a compile error where the
declarations state both spellings (`EXPR-12.1.3`) and `ENGINE_ERROR` otherwise, never a partial total
in an unstated currency. An empty money list is `UNKNOWN`, because it names no currency to sum into,
and a list with an undetermined element answers as `EXPR-10.2.3` states.

## 8. Outcomes, the 4×4 lattice and propagation

[EXPR-8.1.1] The outcome domain is `PASS | FAIL | UNKNOWN | DEFERRED`. Lifting a boolean result to
an outcome maps `true` to `PASS` and `false` to `FAIL`; `UNKNOWN` and `DEFERRED` lift to themselves.

[EXPR-8.1.2] `and` is the following total, commutative operation. The precedence is
`FAIL > UNKNOWN > DEFERRED > PASS`.

| `and`          | `PASS`     | `DEFERRED` | `UNKNOWN` | `FAIL` |
| -------------- | ---------- | ---------- | --------- | ------ |
| **`PASS`**     | `PASS`     | `DEFERRED` | `UNKNOWN` | `FAIL` |
| **`DEFERRED`** | `DEFERRED` | `DEFERRED` | `UNKNOWN` | `FAIL` |
| **`UNKNOWN`**  | `UNKNOWN`  | `UNKNOWN`  | `UNKNOWN` | `FAIL` |
| **`FAIL`**     | `FAIL`     | `FAIL`     | `FAIL`    | `FAIL` |

[EXPR-8.1.3] `or` is the following total, commutative operation. The precedence is
`PASS > UNKNOWN > DEFERRED > FAIL`.

| `or`           | `PASS` | `DEFERRED` | `UNKNOWN` | `FAIL`     |
| -------------- | ------ | ---------- | --------- | ---------- |
| **`PASS`**     | `PASS` | `PASS`     | `PASS`    | `PASS`     |
| **`DEFERRED`** | `PASS` | `DEFERRED` | `UNKNOWN` | `DEFERRED` |
| **`UNKNOWN`**  | `PASS` | `UNKNOWN`  | `UNKNOWN` | `UNKNOWN`  |
| **`FAIL`**     | `PASS` | `DEFERRED` | `UNKNOWN` | `FAIL`     |

[EXPR-8.1.4] `not` is `not(PASS) = FAIL`, `not(FAIL) = PASS`, `not(UNKNOWN) = UNKNOWN`,
`not(DEFERRED) = DEFERRED`.

[EXPR-8.1.5] De Morgan's laws hold for every pair of outcomes:
`not (A and B) == (not A) or (not B)` and `not (A or B) == (not A) and (not B)`. An implementation
MUST satisfy all sixteen pairs for both laws.

[EXPR-8.1.6] A missing local reading (`UNKNOWN`) MUST NOT be masked by a server-only check
(`DEFERRED`). The tables in `EXPR-8.1.2` and `EXPR-8.1.3` are the mechanism that enforces this:
`UNKNOWN and DEFERRED` is `UNKNOWN`, and `UNKNOWN or DEFERRED` is `UNKNOWN`.

[EXPR-8.1.7] Every construct that consumes a value propagates an undetermined operand unchanged,
except where a clause below states otherwise. A construct MUST NOT substitute `null`, `0`, `false`
or an empty list for an undetermined operand.

[EXPR-8.1.8] A rule's status is the outcome of its lifted expression. A construct that yields a
non-boolean value for a rule kind that needs an outcome is a type error at compile time.

## 9. Evaluation order, conditionals and presence

[EXPR-9.1.1] Results MUST be independent of evaluation order. An implementation MAY short-circuit
`and` only on `FAIL` and `or` only on `PASS`; it MUST NOT stop earlier, because a later operand may
produce `FAIL` where earlier operands produced `UNKNOWN`. An operand that raises `ENGINE_ERROR`
decides nothing: the construct's outcome is `UNKNOWN` and the diagnostic names the path, unless a
short-circuit already decided the construct before reaching it (`RULES-2.1.9`). That is the one place
order is observable, and it is the reason an implementation MUST NOT reorder operands.

[EXPR-9.1.2] `if(cond, a, b)` is lazy. When `cond` is `true` only `a` is evaluated; when `false` only
`b` is evaluated. When `cond` is `UNKNOWN` or `DEFERRED`, neither branch is evaluated and `if`
returns that same sentinel.

[EXPR-9.1.3] `??` returns its left operand unless that operand is explicit `null` or absent, in which
case it returns the right operand. `??` MUST NOT coalesce `UNKNOWN`, `DEFERRED`, a redacted value,
`false`, `0` or an empty string. `UNKNOWN ?? x` is `UNKNOWN` and `DEFERRED ?? x` is `DEFERRED`.

[EXPR-9.1.4] `present(p)` is `true` exactly when the path holds a value that is neither absent nor
`null`. For a redacted path it is `false`, because presence is unknown rather than confirmed. A path
that crosses a computed writer is answered from what the record holds at that path, whether or not this
device may read it: a container the submission does not hold — or holds as `null` — holds the members a
writer composes into it, so it is present, and where the composed value is undetermined presence is
unknown, so both `present(p)` and `absent(p)` are `false` rather than either confirming a state the
record does not have (`EXPR-5.1.7`, `EXPR-9.1.5`).

[EXPR-9.1.5] `absent(p)` is `true` exactly when the path is genuinely absent. For a redacted path it
is `false`. `present(p)` and `absent(p)` are never both `true`, and neither is `true` for a redacted
path; an implementation MUST NOT report `absent(p) === true` where presence is merely unknown. A
container the overlay composes is not genuinely absent (`EXPR-9.1.4`), so `absent(p)` is `false` for it
even though the submission never held it; one whose composed member is undetermined is `false` here too,
because presence is unknown rather than confirmed.

[EXPR-9.1.6] `is_relevant(p)` is `false` when the field is not visible, is masked or is hidden, and
`true` otherwise. It reads relevance metadata, never the value.

A field is not visible when its access overlay masks or hides it (`spec/semantics/access-v1.md`), or
when a `visible` rule that names it decided `FAIL` (`spec/semantics/rules-v1.md` `RULES-2.1.4`). A
`visible` rule that is `UNKNOWN` or `DEFERRED` leaves the field visible, so `is_relevant(p)` is
`true` for it; the question is never left undecided, because relevance is metadata and a construct
that consumed it would otherwise have nothing to fold. A path that traverses a hidden container is
not relevant either: hiding a container hides what it holds. A comprehension binder is not a field,
so a binder-scoped path is relevant — the element was delivered to the expression before it could
read it.

[EXPR-9.1.7] A path that resolves to a `masked`, `hidden` or stored `write_only` location evaluates to
`UNKNOWN` and raises `ACCESS_DENIED` on first read. `allowMaskedRead` lifts that only for `masked`
and `hidden`, never for a stored `write_only` value.

[EXPR-9.1.8] A path marked `redacted` evaluates to `DEFERRED`, not `UNKNOWN`.

## 10. Lists, comprehensions and aggregates

[EXPR-10.1.1] A list literal `[a, b, c]` evaluates its elements left to right and preserves order.
`contains` and `in` use the equality rule of `EXPR-5.1.10`, and it applies to a list an expression
computed exactly as it applies to a list literal: a member of a computed list carries no declared
domain of its own, so the operand whose domain the artifact states is the one the comparison
widens, and `1 in if(c, [decimal "1"], [])` is `true`.

[EXPR-10.1.2] A comprehension `x in xs: body` evaluates `body` once for each element of `xs` in source
order and produces a list. `$it` is the current element, `$i` its index, `$prev` and `$next` its
neighbours. At a boundary no neighbour exists, so `$prev` at the first element and `$next` at the last
evaluate to the empty value `null`: `empty($prev)` and `$prev == null` are `true` there (decided
absence), while a member access such as `$prev.field` still lifts to `UNKNOWN` (`EXPR-5.1.12`), so an
absent neighbour never fabricates a value or silently passes an unsatisfied comparison. An element
that exists and is `null` is the same empty value, and an element that is `UNKNOWN`, `DEFERRED` or
withheld propagates. Inside an `item`-scoped rule `$row` names the rule's own row and is not rebound
by a nested comprehension, so a body that iterates that row keeps a stable handle on it.

[EXPR-10.1.3] The role of `body` is fixed by the built-in that consumes the comprehension. For `sum`,
`sum`, `min`, `max`, `avg`, `median`, `first`, `last` and `mode` the body is a value projection, and
the comprehension produces the projected values. `map` produces that list itself, one projected value
per element (`EXPR-10.2.11`). For `all`, `any`, `count_where` and `filter` the body is a predicate,
and the comprehension produces the body's outcome per element in source order (`EXPR-10.1.2`); `all`
and `any` fold those outcomes with the lattice of `EXPR-8.1.2` and `EXPR-8.1.3`, `count_where` counts
the `PASS` ones, and `filter` keeps the elements whose outcome is `PASS` (`EXPR-10.2.12`). The
predicate's outcomes are never filtered away before the fold, because dropping an
`UNKNOWN` element would make `all` pass on a missing reading and `count_where` undercount it. An
undecided element makes `count_where` undecided, never smaller: `count_where(r in f_rows: r.amount > 0)
== 0` is `UNKNOWN` when the amounts are unreadable, not `true`. This is why `count_where(x in xs: pred)`
counts matches while `sum(x in xs: value)` sums values.

[EXPR-10.1.4] The two-role form `x in xs: value if pred` projects `value` only for the elements where
`pred` is `true`. A `pred` that is `UNKNOWN` or `DEFERRED` makes the whole produced list undetermined,
never a silently shorter list.

[EXPR-10.1.5] When the operand of an aggregate is not a list — because it is absent, `null`,
`redacted`, `UNKNOWN` or `DEFERRED` — the aggregate returns `UNKNOWN` for absent or `null`,
`DEFERRED` for `redacted`, and the operand's own sentinel otherwise. Only a present `[]` is empty.

[EXPR-10.2.1] `all([])` is `PASS` and `any([])` is `FAIL`, so an author who means "no items recorded"
MUST state the empty case rather than let absence decide it. `xs ?? []` supplies that case, and it is
the right spelling for presence, for `len` and for `all`/`any`. It is not a spelling for an aggregate
over a member: the coalesced list carries no element declaration, so a money `sum` over `xs ?? []` is
`UNKNOWN` and a member read through the binder has no domain to compare in. Declare `minItems: 1` on
an array a form cannot leave empty; the operand is then a declared list and every member keeps its
domain.

[EXPR-10.2.2] `sum([])` is `0` for a numeric element type (`EXPR-6.1.9`).
`sum([])` over money, `min([])` and `max([])` are `UNKNOWN`: money names no currency to sum into, and
there is no element to choose. `sum` returns `0` only for a truly empty list and never because an
element is missing.

[EXPR-10.2.3] In a non-empty list, a value aggregate returns `UNKNOWN` if any element is `UNKNOWN`,
otherwise `DEFERRED` if any element is `DEFERRED`: `UNKNOWN` beats `DEFERRED`. This rule applies to
`sum`, `min` and `max`, and to an element that is `null`, which is a missing reading rather
than a zero (`EXPR-5.1.12`). `len` counts the entries the list holds, so a `null` entry is still an
entry; `count_distinct` counts a `null` element as one value of its own. `all` and `any` fold their elements with the total operations of `EXPR-8.1.2`
and `EXPR-8.1.3` instead, so a decided `FAIL` (for `all`) or `PASS` (for `any`) wins over an
undetermined element exactly as it does for the `and`/`or` connectives: `all([FAIL, UNKNOWN])` is
`FAIL`, `any([PASS, UNKNOWN])` is `PASS`, and De Morgan's laws hold for them (`EXPR-8.1.5`). For a
comprehension operand the fold visits its elements in source order and MAY stop at the element that
decides it, in the same place `and` may stop on `FAIL` and `or` on `PASS` (`EXPR-9.1.1`). An element
that raises `ENGINE_ERROR` decides nothing, so it makes the aggregate `UNKNOWN` with the diagnostic
naming the path — unless the fold was already decided before it was reached: a comprehension over
`[FAIL, <raising>]` is `FAIL` for `all`, and one over `[PASS, <raising>]` is `PASS` for `any`, while
the same raising element first makes each `UNKNOWN`. An implementation MUST NOT reorder the elements to
reach a deciding one past a raising one. A list literal's members are evaluated by the literal before
the aggregate sees the list (`EXPR-10.1.1`), so a raising member there decides the whole construct
before the fold starts.

[EXPR-10.2.4] Aggregates MUST NOT return a partial result. An implementation that has already
accumulated values MUST discard them when a later element is undetermined.

[EXPR-10.2.5] `is_unique(xs)` is `true` when the elements of `xs` are pairwise distinct under the
equality rule of `EXPR-5.1.10`; `is_unique(xs, key)` applies the same test to the values of the
member `key` of each element, and `is_unique(xs, [k1, k2])` to the ordered tuple of those members.
`is_unique(x in xs: key)` takes the key from a comprehension projection, which is how a key that is an
expression rather than one member path is spelled. The one-argument form's elements MUST be values of
one domain; the two-argument form's elements MUST be records, and each entry of `key` is a path
relative to each element, not a record path. `count_distinct(xs)` counts the same equality classes
that `is_unique` compares, and an undecided element makes it undecided.

The answer is a fold over the whole list, never a decision taken at the first duplicate, because a
duplicate does not settle uniqueness when another element is undecided. The outcome follows
`UNKNOWN > DEFERRED > false > true`: an element this device cannot read makes the result `UNKNOWN`,
an element withheld from it makes the result `DEFERRED` unless an `UNKNOWN` element is also present,
and only when every element is decided does a repeated value make the result `false`. An absent
`key` on any element — or an element that is not a record in the two-argument form — makes the
result `UNKNOWN`, since a member the element does not hold could still collide. A `null` key is the
empty value and equality compares it (`EXPR-6.1.3`), so two `null` keys are a duplicate while one
`null` beside a decided key is not. The result MUST NOT depend on the order the elements are
presented in (`EXPR-9.1.1`).

[EXPR-10.2.6] Summing money is `sum` over a money list, which stays in the money domain and answers
`money<C, S>`; projecting `money_minor` into a numeric sum is a different question, and its
empty-list zero is decimal text rather than an amount in an unstated currency.

[EXPR-10.2.7] `avg(xs)` and its comprehension form `avg(x in xs: expr)` return the exact arithmetic
mean of the numeric elements as canonical `decimal` text. The element domain is `integer` or `decimal`
and the two widen to `decimal`; `money` MUST be refused at compile time, because a currency amount
divided by a count need not fall on a minor unit and the language has no half-cent. An empty list is
`UNKNOWN`: a numeric `sum` starts from decimal `0`, but a mean has no count to divide by, the same
reason money `sum` is undecided over an empty list (`EXPR-10.2.2`). When the exact quotient has no
finite decimal spelling inside the 34-digit budget — `avg([1, 2, 2])` — the answer is `UNKNOWN`, never
a rounded value: the language does not silently choose a precision. An author who wants a stated
precision writes `round(sum(xs) / count(xs), 4)`. The element rules of `EXPR-10.2.3` and
`EXPR-10.2.4` apply unchanged.

[EXPR-10.2.8] `median(xs)` and `median(x in xs: expr)` return the middle element under the canonical
decimal order, or the exact midpoint `(a + b) / 2` of the two middle elements for an even count.
Ordering is exact decimal comparison, never a binary float and never code-point order of the text.
Halving always terminates in base 10, so the even-count answer is exact and needs no rounding. An
empty list is `UNKNOWN`, `money` is refused at compile time exactly as for `avg` (`EXPR-10.2.7`), and
the element rules of `EXPR-10.2.3` and `EXPR-10.2.4` apply.

[EXPR-10.2.9] `first(xs)` and `first(x in xs: expr)` return the first element, or the first projected
value the filter keeps, in source order. An empty list is the empty value `null` — the same answer
`$prev` gives at a boundary with no neighbour (`EXPR-10.1.2`) — and never `UNKNOWN`. The operand MUST
be a list of primitives, because `T | null` is a value of one domain: a list of records is a compile
error, and the repair is a projection such as `first(r in xs: r.code)`. An element that cannot be read,
and a filter that cannot be decided before a kept element is reached, make the result undetermined
(`EXPR-10.2.3`); a `null` element is a value and is returned as one.

[EXPR-10.2.10] `last(xs)` and `last(x in xs: expr)` return the last element, or the last projected
value the filter keeps. It reads every element, because an undetermined later element could be the
last, so an undetermined element anywhere makes the whole answer undetermined. An empty list is
`null`, and the operand is restricted exactly as `EXPR-10.2.9` states.

[EXPR-10.2.11] `map(x in xs: expr)` produces one value per element, in source order, and returns a
list of the projection's type: `map` over a list of records that projects `x.amount` is
`list<decimal>`. The two-role form `map(x in xs: expr if pred)` projects only the elements the
predicate keeps, and is the same comprehension form the aggregates parse (`EXPR-10.1.4`); a
predicate that is `UNKNOWN` or `DEFERRED` makes the produced list undetermined rather than silently
shorter. A projection the type system can state is admitted, composites included when the consumer
accepts them; a projection it cannot state is refused rather than widened. The produced list is
capped by the evaluation's element budget (at least 10,000 and at most 1,000,000 elements,
`EXPR-17.1.1`), so a nested
map cannot multiply its way past the pass allowance: exceeding the cap is a refusal naming the
dimension and the limit, never a truncated list.

[EXPR-10.2.12] `filter(x in xs: pred)` returns a copy of the elements the predicate keeps, in source
order, with the operand's own `list<T>` type. Its comprehension takes a predicate only; projecting
kept elements is `map(x in xs: expr if pred)` (`EXPR-10.2.11`), and an author who wants every
element passes the list itself. The same element cap and the same undetermined rule as
`EXPR-10.2.11` apply, and each kept element keeps the sidebands of the row it came from, so a
withheld member is not read as an absence after the copy.

[EXPR-10.2.13] `mode(xs)` and `mode(x in xs: expr)` return the most frequent value, with ties
resolved by the smallest value under the canonical order — exact decimal comparison for numerics,
code-point comparison for text, and canonical text order for dates and instants — so the answer does
not depend on the order the elements arrive in. Ordering a tie is what the canonical order is for, so
`mode` accepts the domains that have one: `integer`, `decimal`, `string`, `date`, `instant` and
`boolean`. `money` and `quantity` are refused at compile time, because their order needs a currency
or a unit the element does not carry, and a record or list has no order at all. An empty list is the
empty value `null` (`EXPR-10.2.9`); an element that cannot be read makes the answer undetermined
(`EXPR-10.2.3`, `EXPR-10.2.4`).

[EXPR-10.2.14] `sort(xs)` returns a copy of `xs` in the canonical order its element domain
states — exact decimal comparison across `integer` and `decimal`, code-point comparison for text,
and canonical text order for dates, instants and times; money and quantity order within one
currency or unit. The sort is stable: elements the order calls equal keep their input order. The
element type must be orderable, and a `list` that declares no element type is refused at compile
time; an element whose order does not exist is `ENGINE_ERROR`. The result is `list<T>` with the
operand's own element type, and an element that cannot be read makes the whole answer undetermined
(`EXPR-10.2.3`, `EXPR-10.2.4`).

[EXPR-10.2.15] `slice(xs, start, count)` returns the `count` elements from `start`, clamped to the
list: a start at or past the end is `[]`, and a window that runs past the end stops there. A
negative start or count is `ENGINE_ERROR`; the compile-time refusal states it where the operand is
written. The result is `list<T>` with the operand's element type, and the element cap of
`EXPR-10.2.11` applies.

[EXPR-10.2.16] `distinct(xs)` returns a copy with the first occurrence of each value kept, in input
order, comparing under the equality rule (`EXPR-5.1.10`): `[decimal "1", 1]` is one value, and text
is never coerced to a number. The element type must be primitive, because the equality rule is a
rule about values of one domain; a record or list element is refused at compile time. The element
cap of `EXPR-10.2.11` applies, and an element that cannot be read makes the whole answer undetermined.

[EXPR-10.2.17] `reverse(xs)` returns a copy of `xs` in reverse order. It is a copy, never an
in-place edit: an expression has no identity, so a list a path read must not change under a later
rule. The result is `list<T>` with the operand's element type, and the element cap of
`EXPR-10.2.11` applies.

## 11. Numerics

[EXPR-11.1.1] Decimal arithmetic is exact base-10 arithmetic carried at an internal precision of 34
significant digits. An implementation MUST NOT use binary floating point.

[EXPR-11.1.2] An operation whose exact result has more than 34 significant digits, whose magnitude
exceeds the representable exponent range, or whose integer result leaves the range of
`EXPR-5.1.2` MUST fail with `ENGINE_ERROR` rather than silently rounding. The representable exponent
range is at most 4,096 integer digits and at most 4,096 fraction digits, which is
`-4096 <= e <= 4095` for the leading digit's exponent `e`: `pow(10, 4096)` has 4,097 integer digits
and is `ENGINE_ERROR`, while the widest admitted magnitude has 4,096. The arithmetic and the operand
readers hold the same bound, so a value an operation produces is a value `+`, `round` and
`parse_decimal` accept.

[EXPR-11.1.3] The canonical decimal text of a value has no exponent, no leading zeros except a single
`0` before the point, no trailing fractional zeros, and no negative zero: `1.50` is written `1.5`,
`1.00` is written `1`, and `-0` is written `0`. Arithmetic produces canonical text, and comparison,
hashing and reporting operate on canonical values. An implementation MUST NOT accept non-canonical
wire text and normalise it (`MODEL-7.1.2`); normalisation is how a computed value is rendered, not how
an input is repaired.

[EXPR-11.1.4] `round(x, places)` rounds to `places` fraction digits, nearest with ties away from
zero (Excel's ROUND). `round_up` rounds away from zero (ROUNDUP), `round_down` toward zero
(ROUNDDOWN), and `round_even` to the nearest even last digit (banker's rounding). `places` MUST be
an integer `0..34`. The rounding policy is the function's name: no call in this family takes a mode
string. An author who wants a stated number of fraction digits composes `round(a / b, places)`, or one of its named siblings; no operator takes a scale or a mode.

[EXPR-11.1.5] `/` over two `integer` or `decimal` operands returns `decimal`. The quotient MUST be
computed at 34 significant digits and rounded once with `half_even`, whatever the operands'
domains and widths; an exactly terminating quotient is returned exactly. The result is canonical
decimal text (`EXPR-11.1.3`), and a quotient that leaves the exponent budget of `EXPR-11.1.2` is
`ENGINE_ERROR`. A stated scale is a composition (`round(a / b, places)`); `//` is the integer
form and `%` its remainder.

A `money / money` whose operands share one `currency` and `scale` returns the `decimal` ratio of
their minor units (`EXPR-12.1.8`). A measured value divided by a unit-less number keeps its own
unit and rounding target (`EXPR-11.1.14`). A zero divisor written as a literal is
`INVALID_CONSTANT_EXPRESSION` at compile, and a zero divisor that arrives in the record is
`ENGINE_ERROR` at run time (`EXPR-11.1.6`); no divisor is replaced by zero or by a sentinel.

[EXPR-11.1.6] `/`, `//` and `%` with a zero divisor are `ENGINE_ERROR`. No division by zero returns `null`, `0` or a sentinel.

[EXPR-11.1.7] `//` and `%` follow Python's floor pair: `a // b` rounds toward negative infinity and
`a % b` carries the divisor's sign, so `-7 // 2` is `-4`, `-7 % 2` is `1`, and `7 % -2` is `-1`.
The definition is the identity `a == (a // b) * b + a % b`, which MUST hold for every integer pair,
negative operands included.

[EXPR-11.1.8] `pow(x, y)` is a power at the language's arithmetic precision. `y` is any numeric
value. An `integer` base with a non-negative `integer` exponent returns an `integer` by repeated
squaring; every other pair returns canonical decimal text, including a `decimal` base, a
fractional exponent and a negative exponent, and that text is rounded once to 34 significant
digits with `half_even` (`EXPR-11.1.1`, `EXPR-11.1.5`). An integer result outside the range of
`EXPR-5.1.2` is `ENGINE_ERROR`, and a value with no finite decimal result is `ENGINE_ERROR`
(`EXPR-11.1.2`). `pow(x, 0)` is `1` in the base's domain. A `money`, `quantity` or `duration`
base is `TYPE_MISMATCH` naming the numeric conversion to use.

The source spellings `**` and `^` desugar to this call, and the printer emits `pow(a, b)`. They
are the integer-exponent spelling: `**` requires a non-negative `integer` exponent, a fractional
one is `TYPE_MISMATCH` naming `pow(a, b)`, and a negative one is `TYPE_MISMATCH` naming
`round(a / b, places)`.

[EXPR-11.1.9] `min` and `max` return an operand value, not a copy with different canonicalisation.

[EXPR-11.1.10] An integer operation that overflows the range of `EXPR-5.1.2` is `ENGINE_ERROR`;
it MUST NOT wrap.

[EXPR-11.1.11] `abs(x)` returns the magnitude of `x` in the operand's own domain: an `integer` stays
an `integer`, a `decimal` stays exact canonical text with every digit preserved, and `money` keeps its
`currency` and `scale` with the sign of `minor` removed. Negation is a sign flip, never a rescale, so
`abs` never rounds and never widens `integer` to `decimal`. An undetermined operand propagates
(`EXPR-8.1.7`).

[EXPR-11.1.12] `ceil(x)` is the least integer not below `x`, rounding toward positive infinity; it is
`round(x, 0, "ceiling")` composed with the integer domain, so `ceil(-2.9)` is `-2`. The operand is a
`decimal`; an `integer` operand is a type error, since it is already its own ceiling and
`to_decimal(n)` states the widening. A result outside the canonical integer range of `EXPR-5.1.2` is
`ENGINE_ERROR` (`EXPR-11.1.2`), and the result is never negative zero.

[EXPR-11.1.13] `floor(x)` is the greatest integer not above `x`, rounding toward negative infinity:
`floor(-2.1)` is `-3`. It follows `EXPR-11.1.12` in operand domain, range check and the prohibition on
negative zero.

[EXPR-11.1.14] A unit propagates through multiplication and division by a unit-less number, and two
values of one unit divide into a plain number: `money ± money` is money of one currency and scale,
`money × number` and `number × money` are money, `money ÷ number` is money, and `money ÷ money` is
the decimal ratio; the same matrix holds for `quantity` and `duration` with their unit. A measured
result is rounded to the value's declared scale with `half_up`, so `money<AUD, 2> × 1.15` is money
at scale 2 without the author stating a scale. `money × money`, `quantity × quantity` and
`duration × duration` are `TYPE_MISMATCH`, because the result would be a squared or cubed unit the
language cannot name, and so is multiplying or dividing one measured domain by a different one
(`money × quantity`, `money ÷ duration`): a measured value is not a multiplier, and its unit would
have to be discarded to read it as one. `number ÷ money`, `number ÷ quantity` and `number ÷ duration` are
`TYPE_MISMATCH` for the same reason. A result whose unit cannot be named is refused in one
sentence naming the unit problem, never coerced to a bare number. An author never states a scale, a
mode or a conversion for these operators: the domain carries its rounding target the way it carries
its unit, and a different rounding is a function name (`round`, `round_up`, `round_down`,
`round_even`, `floor` or `ceil`).

## 12. Money

[EXPR-12.1.1] `money_minor(m)` returns the minor-unit amount as an exact `decimal`.

[EXPR-12.1.2] `money_from_minor(x, currency, scale, mode)` is the only conversion from a decimal to
`money`. `mode` is REQUIRED and MUST be one of the six rounding modes the runtime carries (`up`, `down`, `ceiling`, `floor`, `half_up`, `half_even`); there is no default rounding mode. The result's `minor` is `round(x, 0, mode)` as a canonical integer string.

[EXPR-12.1.3] `+` and `-` on money require identical `currency` and identical `scale`, and the result
carries that spelling. The operands' types are `money<C, S>`; `unknown` in a slot unifies with
anything and yields `unknown`, so two unpinned spellings compile and the runtime decides. A mismatch
between two known spellings is a compile error (`TYPE_MISMATCH`) naming both, in the form
`` `+` compares one money spelling, got AUD/2 and NZD/2 ``. A mismatch the declarations cannot see —
an `unknown` slot whose value differs at run time, or a list whose elements disagree — is
`ENGINE_ERROR`, never a coerced or partial total.

[EXPR-12.1.4] `*` with two `money` operands is a compile error (`TYPE_MISMATCH`), because the
result would name a squared currency (`EXPR-11.1.14`); one money operand beside a unit-less number
is the scaling form of `EXPR-12.1.8`, whose result is money. `+` and `-` are the money forms
(`EXPR-12.1.3`), and unary `-` has no money form (`MONEY_ARITHMETIC`). These are compile checks,
not runtime ones.

[EXPR-12.1.5] Every money result is normalised so that `minor` is never `-0`.

[EXPR-12.1.7] A money literal may state its amount and currency directly:
`money "5000.00" "AUD"`. The amount is decimal text with at most six fraction digits — an optional
`-`, a `0` or a non-zero digit followed by digits, and an optional `.` and one to six digits — and
the currency is three upper-case ASCII letters. A money literal's scale is its fraction-digit count,
and its text is not required to be canonical decimal text (`EXPR-11.1.3`): a trailing fractional
zero states the scale rather than being dropped. The literal's type is `money<currency, scale>`, so
a comparison or sum against a value of another currency or scale is the `EXPR-12.1.3`
`TYPE_MISMATCH`, and nothing is converted. The value is exactly the one `money_from_minor` produces
for the same amount and scale, with no rounding. The form states the scale by its spelling
(`"5000.00"` is scale 2, `"5000"` is scale 0) because a literal whose type depended on the expression
it sits in would not be a literal; a _computed_ amount, or a currency only known at evaluation time,
is written with `money_from_minor`, the one conversion from a decimal.

[EXPR-12.1.8] `money / money` requires operands of one `currency` and `scale`, the same rule as
`+` and `-` (`EXPR-12.1.3`), and returns the `decimal` ratio of their minor units at the `/`
precision and rounding (`EXPR-11.1.5`). `money * number` and `money / number` keep the money
domain, rounding to its declared scale with `half_up` (`EXPR-11.1.14`). A static spelling
mismatch between two money operands is `TYPE_MISMATCH` naming both; a mismatch only the values
state is `ENGINE_ERROR`. `money * money` and `number / money` are the unit refusals of
`EXPR-11.1.14`, never a coerced amount.

[EXPR-12.1.6] Axiom Expr returns validated non-negative integer basis-point weights; largest-remainder
allocation belongs to the host money service and MUST NOT be implemented in Expr v1.

## 13. Dates and instants

[EXPR-13.1.1] Civil date arithmetic is proleptic Gregorian and independent of any time zone, of the
host locale database and of `Intl`.

[EXPR-13.1.2] `add_days(d, n)` shifts by `n` civil days, correctly across month and leap-year
boundaries.

[EXPR-13.1.3] `add_months(d, n)` clamps to the last day of the target month: `2026-01-31` plus one
month is `2026-02-28`, and `2024-01-31` plus one month is `2024-02-29`.

[EXPR-13.1.4] `days_between(a, b)` and `months_between(a, b)` return the signed whole number of units
from `a` to `b`, truncated toward zero. `months_between` counts whole calendar months, not a
day-scaled average: `2026-01-31` to `2026-02-28` is one month and `2026-01-31` to `2026-02-27` is
zero, so "within one month" is not the same test as "28 days or fewer".

[EXPR-13.1.8] `add_minutes(t, n)` returns the instant `t` shifted by `n` whole minutes, exactly,
with no rounding. Both operands are required: `t` is an `instant` and `n` an `integer`, so a
`date` is a type error. A result outside the four-digit year range is `ENGINE_ERROR`, the same
ceiling the date shifts enforce, and an undecided operand stays undecided (`EXPR-8.1.7`).
`add_minutes` also accepts a `time` as its first operand (`MODEL-2.1.23`): the result is the clock
reading `n` minutes later, wrapped inside one day because a time names no date. `add_minutes`
composes with multiplication for hours and days rather than adding a family of unit conversions to
the language.

[EXPR-13.1.5] `minutes_between(t1, t2)` returns the signed whole number of minutes from `t1` to `t2`,
truncated toward zero. Both operands MUST be `instant`; a `date` operand is a type error.
`minutes_between` also accepts two `time` values (`MODEL-2.1.23`), where the answer is `t2 - t1`
inside the same day and is not wrapped, and two `duration` values of one unit
(`MODEL-2.1.24`), where the answer is the whole minutes between them; a mixed duration unit is a
type error when the declarations prove it and `ENGINE_ERROR` otherwise.

[EXPR-13.1.6] An `instant` is never derived from a `date` inside Expr, and the only conversion
from an `instant` to a `date` is `civil_date(t)` (`EXPR-13.1.10`), which reads the UTC date part
of the instant. Every other conversion is a host responsibility.

[EXPR-13.1.7] An invalid civil date such as `2026-02-30` is `ENGINE_ERROR` when it arrives from a
boundary; it MUST NOT be normalised into a neighbouring day.

[EXPR-13.1.9] `add_years(d, n)` shifts a civil date by `n` whole years, clamping the day to the length
of the target month: `2024-02-29` plus one year is `2025-02-28`, and plus four is `2028-02-29`. The
clamp is `EXPR-13.1.3`'s rule applied year-first, so a large `n` refuses the year range rather than
overflowing a month count. An undetermined operand propagates (`EXPR-8.1.7`).

[EXPR-13.1.10] `start_of_day(t)` returns the UTC instant at `00:00:00.000Z` of the civil date `t`
falls on. An instant carries no zone and a civil day begins at a different instant in every zone, so
UTC midnight is the only boundary the language can state without reading a locale or a time-zone
database; the result is exactly `YYYY-MM-DDT00:00:00.000Z` for the date part of `t`.
`civil_date(t)` returns that civil date itself: the `date` part of the instant's canonical spelling.
It is the explicit conversion a date window needs, `days_between(context.record_date,
civil_date(f_submitted_at))`, and `year(civil_date(t))` reads a component. `start_of_day(d)` over a
`date` would be the identity, and so would `civil_date(d)`; neither is a built-in.

[EXPR-13.1.11] `duration_minutes(d)` and `duration_seconds(d)` answer the whole number of minutes or
seconds a `duration` names, converting `minutes`, `hours` and `seconds` explicitly
(`MODEL-2.1.24`). The answer is an `integer`; a conversion that would lose a part — 90 seconds to
minutes — is `ENGINE_ERROR` rather than a truncation, because v1 performs no implicit conversion and
an explicit one must be exact. An undetermined operand propagates (`EXPR-8.1.7`).

[EXPR-13.1.12] `year(d)`, `month(d)`, `day(d)` and `weekday(d)` read a civil date's components:
the year in `1`–`9999`, the month in `1`–`12`, the day of the month in `1`–`31`, and the ISO 8601
weekday with Monday `1` through Sunday `7`. Each is total on a valid `date` and refuses an
`instant` at compile time, because deriving an instant's civil date is the timezone rule the
language does not own (`EXPR-13.1.10`); `year(civil_date(t))` is the explicit spelling, where
`civil_date` reads the UTC date part of the instant. The answer is computed from the civil fields,
never from the device clock, and an undetermined or empty operand answers `UNKNOWN` rather than a
component of zero (`EXPR-8.1.7`).

[EXPR-13.1.13] `parse_date(s)` converts text to `date`, and answers the empty value `null` when the
text is not a civil date (`EXPR-6.1.12`). It is the exact analogue of `parse_integer` and
`parse_decimal`: text a caller typed is data, so a miss is an ordinary result and never an
`ENGINE_ERROR`. The grammar is the canonical `YYYY-MM-DD` form, and a day that does not exist,
such as `2026-02-30`, is a miss — it is not normalised into a neighbouring day (`EXPR-13.1.7`).
An undetermined operand propagates; the empty value stays the empty value.

[EXPR-13.1.14] `parse_instant(s)` converts text to `instant` under the same rule as
`EXPR-13.1.13`, answering `null` for text outside `YYYY-MM-DDTHH:mm:ss.sssZ`. An hour, minute,
second or civil day outside the domain is a miss, and the calendar is checked (a `2026-02-30`
date part is a miss, never a normalised instant). An undetermined operand propagates.

## 14. Strings and patterns

[EXPR-14.1.1] `len(s)` counts Unicode code points, not UTF-16 code units and not grapheme clusters.

[EXPR-14.1.2] `lower(s)` and `upper(s)` map ASCII `A-Z`/`a-z` only. Every other code point is
returned unchanged, so results never depend on the host locale.

[EXPR-14.1.3] String ordering under `<`, `<=`, `>`, `>=` is code-point order.

[EXPR-14.1.4] `ascii_match(s, p)` applies an anchored regular expression to a bounded ASCII subset:
literals `\\. \\- \\[ \\]` escapes, `.`, character classes `[...]` and `[^...]` with ranges, grouping
`( )`, alternation `|`, the anchors `^` and `$`, and the quantifiers `?`, `*`, `+`, `{n}` and
`{n,m}`. Backreferences, lookaround, named groups, Unicode property classes and nested quantifiers
are outside the subset and MUST be rejected at compile time (`PATTERN_UNSUPPORTED`) when the pattern
is statically known; a pattern that arrives as a value is refused at evaluation with `ENGINE_ERROR`.

[EXPR-14.1.5] The pattern MUST be at most 256 code points and the subject at most 4096 code points.
A quantifier is capped at 1024 repetitions. Exceeding a cap is `ENGINE_ERROR` for the subject and a
compile error for the pattern, so no pattern can cause unbounded backtracking.

[EXPR-14.1.6] `starts_with`, `ends_with` and `contains` are literal, case-sensitive substring tests,
not pattern matches.

[EXPR-14.1.7] `replace(s, find, with)` replaces every non-overlapping occurrence of the literal text
`find`, scanning left to right, and inserts `with` unchanged. `find` is never a pattern: no character
in it is special. An empty `find` MUST be refused — at compile time when it is a literal and at
evaluation with `ENGINE_ERROR` when it arrives as a value — because its only reading would insert
`with` at every character boundary. The scan is over code points (`EXPR-14.1.1`), so an astral
`find` matches whole and never splits a surrogate pair.

[EXPR-14.1.8] `split(s, separator)` returns the text between literal occurrences of `separator`, in
order. An empty `separator` MUST be refused exactly as `EXPR-14.1.7` refuses an empty `find`. An empty
subject is one empty segment, not zero segments, so `split("", ",")` is `[""]`.

[EXPR-14.1.9] `substring(s, start, length)` returns the `length` code points of `s` beginning at
`start`, both counted in code points. A negative `start` or `length` MUST be refused at compile time
when the operand is a literal and at evaluation with `ENGINE_ERROR` otherwise. The window is clamped
rather than padded: a `start` at or past the end is the empty string, a `length` of zero is the empty
string, and a window that runs past the end stops at the end.

[EXPR-14.1.10] `index_of(s, find)` returns the code-point index of the first literal occurrence of
`find`, or `-1` when `s` does not contain it. An empty `find` answers `0`, the position every empty
string starts at.

[EXPR-14.1.11] `join(xs, separator)` concatenates a list of text with `separator` between consecutive
entries. An empty list is the empty string; a separator is never emitted on its own. A list whose
elements are not text is a type error at compile time and a value-stated refusal at evaluation.

[EXPR-14.1.12] `matches(s, pattern, flags?)` is an ECMAScript regular-expression search with the `u`
flag always set, so `\p{L}`, `\p{Script=Han}`, `\p{Script=Arabic}`, `\p{Emoji}` and astral characters
are one expression each and the answer never depends on the host locale. The search is unanchored,
equivalent to `RegExp.prototype.test`; an author anchors with `^` and `$` when the whole subject must
match. `flags` is an optional **literal** string drawn from `i`, `m` and `s`; any other flag, a
duplicated flag or a computed flag set is a compile error. `g`, `y` and `d` are not available because
a boolean test has no use for last-index state or match indices. `matches` does not replace
`ascii_match`: that operator remains the bounded ASCII subset it always was (`EXPR-14.1.4`).

[EXPR-14.1.13] A literal `pattern` MUST be validated at compile time: a pattern that does not parse is
a compile error at the expression, and a literal that exhibits catastrophic backtracking MUST be
refused with a diagnostic naming the construct and the repair. The refused shapes are a repeated
group whose body contains a variable quantifier — `(a+)+`, `(\w*)*`, `(a?)+` — and a repeated group
whose alternation has a branch that can match another branch's prefix — `(a|ab)+`. A pattern that
arrives as a value cannot be refused at compile time; it is compiled at evaluation, and an
unparseable or unsafe one is a named refusal carrying `ENGINE_ERROR` rather than an exception that
escapes the evaluation.

[EXPR-14.1.14] A `matches` subject longer than 4,096 code points MUST be refused before the engine
runs, with a refusal whose detail states the measured length and the limit. The answer is never a
silent `false` and never a timeout. An implementation SHOULD compile each `(pattern, flags)` pair
once and reuse it, so an item-scoped rule over many rows does not rebuild the pattern per row.

[EXPR-14.1.15] `concat(a, b, ...rest)` joins two to 32 text operands in order and returns `string`.
It is variadic, and variadic is a property of this operator's signature, not a general escape hatch:
every other built-in keeps its fixed arity, a future variadic operator MUST name its bound, and the
bound keeps one call from becoming a document of unbounded width. A call with fewer than two or more
than 32 operands is a compile error naming the operator and the range; an operand that is not text is
a compile error naming its position. An undetermined operand propagates with `UNKNOWN` winning over
`DEFERRED`, and evaluation folds the operands left to right. `concat` is not the list form:
`join(xs, separator)` remains the way to join a list whose length is a runtime value.

## 15. Lookups, digests and capabilities

[EXPR-15.1.1] `in_set(table, v, asOf?)` is `true` exactly when `v` is a member of the set table's
values. An explicit `asOf` resolves a `data`-bound set for that call and overrides the host's record
date; with neither, such a call is `UNKNOWN` with `STALE_DATA` (`missing_as_of`) rather than dated from
a clock (`DATA-2.1.4`). A `behavior`-bound set is the same set every day, so it ignores both and
answers `MEMBER` or `ABSENT`; naming an `asOf` for it is still the compile error `EXPR-15.1.4`
states. A set's values are dataset scalars (`DATA-1.2.3`), so `v` is one: a `record` or a list is
never a member and is a compile error, and an empty (`null`) `v` lifts to `UNKNOWN` under `EXPR-5.1.12`
rather than answering `ABSENT` on a value the record does not hold. The provenance entry carries the
tested value as its one-entry `key`, so a value no key can express is never queried (`DATA-4.1.5`).

[EXPR-15.1.2] `lookup(table, keys, asOf?)` resolves a keyed table by composite key. `keys` is a list
of canonical scalars, one per key-role column in declaration order; keys are never delimiter-joined
strings. Like `decide_keys`, its result shape is set by the table's hit policy: one row for `UNIQUE`
and `FIRST`, a bounded list for `COLLECT` (`EXPR-15.1.3`).

[EXPR-15.1.3] `decide_keys(table, keys, asOf?)` evaluates a decision table and returns its hit policy
result: one row for `UNIQUE` and `FIRST`, a bounded list for `COLLECT`, in deterministic source-row
order. Its keys are the key vector named directly — one value per key column, in declaration order —
because the language has no record literal with which to build an input record. It requires a
`decision_table` and applies the key-arity check.

[EXPR-15.1.4] `asOf` is REQUIRED for a `binding: 'data'` table and is forbidden for a
`binding: 'behavior'` table. Passing it to a behavior table is a compile error. The one exception is
`in_set`, whose date may be the host's record date instead (`EXPR-15.1.1`); `lookup` and
`decide_keys` name their own because their result depends on the window the call states.

[EXPR-15.1.5] When a required table version is missing or is not the version the artifact pins —
older or newer (`DATA-4.1.4`) — the expression returns `UNKNOWN` and the report carries
`STALE_DATA`.

[EXPR-15.1.6] `digest(coveredTargets, schemaVersion)` returns the `dataHash` of `CANON-4.1.1`: the
lowercase hexadecimal SHA-256 of the restricted-JCS canonical form of
`{ coveredTargets, dataHash: valueBinding, schemaVersion }`, where `valueBinding` is the SHA-256 of the
canonical form of `[{ fieldId, rowKey?, valueDigest }...]` in the order the signature declares its
targets. It is the value a `signature_ref` carries, so the sanctioned verifier is
`digest([...], context.schema_version) == f_signature.dataHash`: a valid signature passes it, and any
edited covered value, changed target list or other schema version fails it. The list MUST bind exactly
the targets the field's mandatory `covers` list declares (`CANON-4.1.1`); the compiler refuses any
other list, and refuses a `signature_capture` field that declares none.

[EXPR-15.1.8] `rule_ok_in(stepId)`, `no_blocking_in(stepId)` and `required_in(stepId)` fold the rules
a declared layout step places (`spec/semantics/rules-v1.md` `RULES-1.1.12`). The step id is a literal,
checked at compile time, and a step the artifact does not declare is `ENGINE_ERROR` naming it rather
than an empty fold. `rule_ok_in` is the conjunction of the placed rules' outcomes; `no_blocking_in` is
`false` when any placed `block`-severity rule blocks; `required_in` is `false` when a placed
`required` rule fired and its member holds no value. They are permitted only inside gate items, like
`rule_ok` and `no_blocking`. A placed rule whose target a `visible` rule hides contributes nothing to
any of the three folds (`RULES-2.1.10`), for the same reason its single-rule forms skip it.

[EXPR-15.1.7] `rule_ok(ruleId)` returns the outcome of the named rule under the same evaluation,
lifted to `boolean` exactly as `EXPR-8.1.1` lifts any outcome; it does not erase `UNKNOWN` or
`DEFERRED` into `false`. A rule whose target a `visible` rule hides answers `PASS`, because the fold
is an admission question about the form the respondent can see (`RULES-2.1.10`); the rule's own
result stays in the report. `no_blocking(kind)` returns `true` when no result of that kind whose effective
severity is `block` blocks under `RULES-1.1.5`: an `UNKNOWN`, `DEFERRED` or blocking `FAIL` makes it
`false`, while a `visible`, `required` or `enabled` `FAIL` states a branch and leaves it `true`. A `warn`
or `info` rule never contributes (see `spec/semantics/rules-v1.md` `RULES-1.1.9`). Both are permitted
only inside gate items and MUST be rejected elsewhere at compile time.

The rule that evaluates the query is not one of the rules it reads, and that exclusion is what makes
`no_blocking("gate")` admissible inside a gate item: a gate asking "is every block gate decided" cannot
have decided itself. A gate's `UNDETERMINED` cause carries the gate's own effective severity, so a
`warn` or `info` gate reports the cause without folding it (`RULES-2.1.2`); only a `block` gate's
undecidedness blocks. Any other rule of the kind is read, and a reference that can only be answered by
reading a rule already in progress is a cycle: the query raises `ENGINE_ERROR`, so the item that asked
it is `UNKNOWN` (`EXPR-9.1.1`, `RULES-1.1.9`) rather than `true` over a rule nobody decided.

## 16. Gates and screens

[EXPR-16.1.1] A gate item MUST report a status for every declared item, not only blocking ones. An
expression error inside a gate item BLOCKS with `ENGINE_ERROR`; `UNKNOWN` records `UNDETERMINED` at the
gate's effective severity (`RULES-1.1.5`) and blocks only where that severity is `block`; `DEFERRED`
does not block a client submit and is flagged for server evaluation.

[EXPR-16.1.2] A screen outcome is one of `SCREEN_PASS`, `SCREEN_FAIL`, `SCREEN_REFER`, `UNKNOWN`,
`DEFERRED`. `SCREEN_REFER` is produced when the screen rule's `referWhen` expression is `true`, and
it takes precedence over binary `PASS`/`FAIL`; it never masks `UNKNOWN`/`DEFERRED`.

## 17. Cost budget and limits

[EXPR-17.1.1] A compiled expression MUST be at most 4000 AST nodes with a maximum depth of 32, and its
source MUST be at most 4000 tokens (`EXPR-3.1.4`). A comprehension source MUST have at most 1000000
elements; a source no declaration backs — a list literal — MUST have at most 10000. A `COLLECT` hit
policy MUST declare a cap of at most 1000 rows.

[EXPR-17.1.2] A rule MUST visit at most the larger of 1000000 AST nodes and 128 nodes per row the
artifact declares, and a pass MUST visit at most the smaller of 128000000 nodes and the sum of its
rules' allowances. The per-row allowance is what lets a rule over a declared record finish: a rule's
visits grow with the rows it addresses, and a fixed per-pass counter spent one rule's allowance
before the later rules ran, reporting rows `UNKNOWN` on an artifact that is legal. Exceeding the
budget is `ENGINE_ERROR` with `COST_BUDGET_EXCEEDED`; an implementation MUST NOT return a truncated
result.

## 18. Diagnostic codes

[EXPR-18.1.1] The runtime problem codes are `UNDETERMINED` (a gate's composed verdict is `UNKNOWN`;
it blocks where the gate's effective severity is `block`, `RULES-2.1.2`),
`ENGINE_ERROR` (evaluation could not complete), `STALE_DATA` (a required artifact version is
missing), `ACCESS_DENIED` (a read was refused by access state), `DEFERRED_SERVER_CHECK` (a
server-tier item was deferred), `REQUIRED_UNKNOWN` (a `required` rule could not read its input, so
the requirement is unsatisfied and the configuration needs a decision — `RULES-2.1.5`),
`ROW_IDENTITY` (a rule that answers per row met an array whose rows it cannot name: two rows share
one key, a row states none, or the array has no reconciled identity),
`SIGNATURE_COVER_EXCLUDED` (the submission projection would withhold a value a signature binds while
exporting that signature — `CANON-6.1.5`), `LATE_BOUND_TYPE_MISMATCH` (a host supplied a value
that contradicts the domain the artifact declares for the slot it is read into; the rule stays
`UNKNOWN` and the host, not the respondent, repairs the input), `UNKNOWN_SCHEMA_VERSION`
(signature verification resolved the signature's recorded `schemaVersion` through the host
catalogue and found no retained artifact for it, so the declarations that locate the covered values
cannot be read and the signature is `unverifiable` rather than `tampered`, `CANON-4.1.3`) and
`CLIENT_ARTIFACT_AT_SERVER_TIER` (a client-tier compiled artifact, whose server-tier rules are
deferred stubs, was passed to a server-tier evaluation, so the pairing is refused before any stub
can be credited as a check that ran).

[EXPR-18.1.2] The compile problem codes are `EXPR_PARSE_ERROR`, `TYPE_MISMATCH`,
`UNKNOWN_IDENTIFIER`, `MONEY_ARITHMETIC`, `PATTERN_UNSUPPORTED`, `COST_BUDGET_EXCEEDED`,
`CYCLE_DETECTED` (a computed field depends on itself), `DUPLICATE_WRITER` (two rules write one
field), `TABLE_NOT_DECLARED` (an expression names an undeclared dataset), `RULE_REFERENCE`
(`rule_ok`, `no_blocking` or a step fold reads the gate fold outside the `gate` rule that
supplies it, so the expression names state its evaluation context cannot answer), `DEPRECATED_BUILTIN`
(the expression calls a name Expr v1 has deprecated, `EXPR-7.1.6`; its severity is `warn` and it
does not refuse the document) and `UNDECIDED_AGGREGATE` (`sum` over a money list, `min` or `max` over any list, folds a list
that may be empty, `EXPR-10.2.2`, `EXPR-7.2.13`; its severity is `warn`, it does not refuse the
document, and a fold the declaration proves non-empty by `minItems` at least one MUST NOT be
reported) and `REQUIRED_ON_ARRAY` (an `array` field declares `required: true` and no `minItems` of
at least one, so the requirement admits an empty list — `MODEL-2.1.17`; its severity is `warn` and it
does not refuse the document). `INVALID_CONSTANT_EXPRESSION` refuses a literal expression that can
never produce a value — integer arithmetic outside the canonical range, a `//` or `%`
by a literal zero, or a `between` range whose low bound is above its high bound (`EXPR-6.1.14`,
`EXPR-11.1.6`, `EXPR-11.1.10`); its severity is `block`. `CONSTANT_COMPARISON` (a comparison is
always true or always false from the values its operands can take, or `matches` tests a literal
empty pattern), `UNSATISFIABLE_CONDITION` (a conjunction or disjunction whose intervals cannot both
hold, or a condition that is the literal `false`), `REDUNDANT_CONDITION` (a disjunction repeats a
branch) and `REQUIRED_NEVER_VISIBLE` (a field is required while its `visibleWhen` can never hold,
`MODEL-2.1.18`) have severity `warn` and do not refuse the document.

[EXPR-18.1.3] Every diagnostic MUST carry a code, a severity, a message key and raw canonical
parameters. It MUST NOT carry locale-specific prose, a rendered message, or the value that was
refused.

[EXPR-18.1.4] Each code in `EXPR-18.1.1` and `EXPR-18.1.2` MUST appear in the generated
diagnostics catalogue with its cause, a minimal example and its fix.

## 19. Conformance and documentation examples

[EXPR-19.1.1] A conforming implementation MUST pass every vector in `spec/corpus/`, and every
vector MUST cite at least one clause and carry a discriminating witness. Every clause a documented
built-in or connective declares MUST be witnessed by a vector whose declared input, context,
environment, access, redaction or expression change flips that vector's outcome or diagnostics, or
listed in the manifest's reasoned `uncovered` set with the test that owns it. Every cited clause MUST
be defined under `spec/semantics/`. Clauses outside the documented built-in and connective surface
are exercised by the implementation's own test suite until a vector covers them.

[EXPR-19.1.2] Fenced `axiom` examples in `docs/` are executable corpus vectors. A fenced
`axiom-schema` block is an executable corpus vector too: it states one whole document, the record and
environment it is evaluated in, and the report members it claims, and it is compiled and evaluated by
the same gate. The notation of both fences, and the walking-skeleton operator subset a two-line
example may use before the full parser lands, are defined in `docs/expr/README.md`.

[EXPR-19.1.3] An implementation MUST treat this document as the single source of truth for the
built-in name set. Docs, generated reference pages and diagnostics are derived from the registry that
implements it; where they disagree with this document, this document governs.
