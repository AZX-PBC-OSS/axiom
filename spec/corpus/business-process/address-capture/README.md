# Address capture

An `address` is `{ line1, line2?, city, region?, postalCode?, country }`, `MODEL-2.1.25`. The required
members are non-empty, every present optional member is non-empty, `country` is an upper-case ISO
3166-1 alpha-2 code, and no unknown member is admitted. `postalCode` is optional because some
countries issue none and a partial geocoder reply may not carry one. Axiom performs no world
postal validation: a host that checks an address against a geocoder states the address it accepted.

`r_country` reads the intrinsic `country` member; the same path reaches `line1`, `line2`, `city`,
`region` and `postalCode`. `r_same` compares the value with itself, which the wire reader refuses to
turn into a second address.

The vector is a `hand` derivation. Its witness changes `f_home.country` to `AU`, which moves the
computed member read.
