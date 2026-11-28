# The fixture corpus

Every document in this directory is test data. All personal data in this corpus is synthetic:
names are fictional, email addresses use `example.com` (the IANA-reserved documentation domain),
phone numbers use reserved fiction ranges, and no fixture is derived from a real person, customer
or property. The addresses are invented streets in placeholder cities, the coordinates name a city
centroid rather than a real site, and the `Gate code 4412`-style access note is a placeholder, not
a working code.

A fixture that looks realistic is meant to exercise a realistic shape — a long name, a money
value, a repeating table, a signature — not to record anyone. If a new fixture needs a phone
number, use a reserved range; if it needs an email, use `example.com` or `example.org`.

The [business-process](business-process/README.md) fixtures are the end-to-end forms the examples
serve; the [expr](expr) fixtures are the expression language's own examples; `sections`,
`sections-permuted`, `walking-skeleton`, `integration` and `tools` carry the remaining rendering,
integration and authoring witnesses.
