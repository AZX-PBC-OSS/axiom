# Coordinate capture

A `coordinate` is `{ latitude, longitude, accuracy? }`, `MODEL-2.1.26`. Latitude and longitude are
canonical decimal text in `-90..90` and `-180..180`; `accuracy` is an optional canonical decimal
radius in metres, at least zero. Decimal text keeps a JSON float out of the canonical hash, and the
ranges are checked by the implementation.

`r_lat` and `r_acc` read intrinsic members. Capture is the host's: the device may be offline, and a
map tile is a renderer choice, never a value the artifact carries. v1 computes no distance and
resolves no place from a coordinate.

The vector is a `hand` derivation. Its witness drops `accuracy`, which moves `r_acc` from a decimal
to the empty value.
