#!/usr/bin/env python3
"""Independently computed golden hash for the corpus vectors.

This script is the oracle of `spec/semantics/canonical-v1.md` `[CANON-3.1.3]`: the golden
`reportHash` is produced here, from each vector's declared input and the compiled
expressions, by a second implementation that never imports or runs
`@azx-pbc/axiom-runtime`. It computes the report the clauses describe, serialises it with
RFC 8785, hashes it with `hashlib`, and refuses to agree unless the vector already carries
exactly that report.

Arithmetic uses Python's `decimal` module at the language's 34 significant digits, and
dates use Howard Hinnant's civil-calendar algorithms, so an agreement here is evidence
that the TypeScript engine implements the specification rather than its own output.

Usage:  python3 spec/corpus/tools/compute_golden_hash.py [--emit <vector path>]

  (no argument)         verify every `spec/corpus/*/*.vector.json` and exit non-zero on
                        any difference, printing one reproduced line per vector
  --emit <vector path>  print that vector's computed report as JSON for authoring it

Standard library only, so the oracle has no dependency the engine could share.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_FLOOR, ROUND_HALF_EVEN, ROUND_HALF_UP
from decimal import ROUND_UP, Decimal, localcontext
from fractions import Fraction
from pathlib import Path

DECIMAL_PRECISION = 34
DECIMAL_TEXT = re.compile(r"^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*[1-9])?$")
PLAIN_DATE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
CURRENCY_CODE = re.compile(r"^[A-Z]{3}$")
INTEGER_TEXT = re.compile(r"^-?(?:0|[1-9][0-9]*)$")
INSTANT_TEXT = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$"
)
TIME_TEXT = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9](?::[0-5][0-9])?$")
SECONDS_PER_DAY = 86400
MAX_SAFE_INTEGER = 9007199254740991
ASCII_WHITESPACE = " \t\n\r\x0b\x0c"

ROUNDING_MODES = {
    "up": ROUND_UP,
    "down": ROUND_DOWN,
    "ceiling": ROUND_CEILING,
    "floor": ROUND_FLOOR,
    "half_up": ROUND_HALF_UP,
    "half_even": ROUND_HALF_EVEN,
}

DIAGNOSTICS = {
    "UNDETERMINED": ("block", "runtime.undetermined"),
    "ENGINE_ERROR": ("block", "runtime.engine_error"),
    "STALE_DATA": ("block", "runtime.stale_data"),
    "ACCESS_DENIED": ("warn", "runtime.access_denied"),
    "DEFERRED_SERVER_CHECK": ("info", "runtime.deferred_server_check"),
    "REQUIRED_UNKNOWN": ("warn", "runtime.required_unknown"),
    "SIGNATURE_COVER_EXCLUDED": ("block", "runtime.signature_cover_excluded"),
}


class Undetermined:
    """One of the two frozen sentinels of `[EXPR-5.1.7]`."""

    __slots__ = ("kind",)

    def __init__(self, kind: str) -> None:
        self.kind = kind

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return self.kind


UNKNOWN = Undetermined("UNKNOWN")
DEFERRED = Undetermined("DEFERRED")
ABSENT = object()
#: A computed entry that was never stored; distinct from a stored `ABSENT` value.
_NOT_COMPOSED = object()

#: The rule kinds whose `FAIL` states a normal branch rather than a record failure
#: (`RULES-1.1.5`): a hidden field, a requirement that does not apply, a control the author
#: left writable. Their `UNKNOWN` and `DEFERRED` arms still fold, because nothing was decided.
BRANCH_FAIL_KINDS = ("visible", "required", "enabled")


class EngineError(Exception):
    """The engine could not complete, which the report carries as `ENGINE_ERROR`.

    `detail` is the value-free cause (`EXPR-18.1.3`): the diagnostic states it as a raw
    canonical parameter so a report says why the rule could not decide, never the value that
    was refused (`CANON-3.1.5`).
    """

    def __init__(self, detail: str, path: str | None = None) -> None:
        super().__init__(detail)
        self.detail = detail
        self.path = path


class NotImplemented(Exception):
    """The oracle has no model of this operation, so it cannot derive the vector.

    This is deliberately not an `EngineError`. An `EngineError` is a refusal the
    specification requires — dividing by zero, adding money in two currencies — and the
    report states it as `ENGINE_ERROR`; a vector that commits that report is evidence.
    This exception says the opposite: the oracle has no implementation to compare, so a
    report it cannot derive must fail the vector rather than coincidentally matching one
    that also says `ENGINE_ERROR`.
    """


class ValueList(list):
    """A list value with the declared domain of each element, as the artifact states it.

    Equality, membership and uniqueness are domain-sensitive (`EXPR-5.1.10`): an integer and
    a decimal compare numerically while a text value that happens to spell digits stays text.
    The domain therefore travels with the element it belongs to rather than being inferred
    from the value's spelling at the point of comparison. An empty list carries no element to
    state one, so the declaration that types the whole list travels beside it: `sum([])` needs
    it to tell a numeric zero (`EXPR-10.2.2`) from the `UNKNOWN` an empty money list answers.
    """

    def __init__(self, values: list, domains: list, element_domain: str | None = None) -> None:
        super().__init__(values)
        self.domains = domains
        self.element_domain = element_domain

    def domain_at(self, index: int) -> str | None:
        return self.domains[index] if index < len(self.domains) else None


# --- RFC 8785 canonical JSON -------------------------------------------------


def _canonical_string(text: str) -> str:
    # RFC 8785 string serialisation: the escapes JSON requires, UTF-8 for the rest.
    return json.dumps(text, ensure_ascii=False)


def canonical_json(value: object) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return _canonical_string(value)
    if isinstance(value, int):
        if abs(value) > 9007199254740991:
            raise EngineError("unsafe integer in canonical JSON")
        return str(value)
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(item) for item in value) + "]"
    if isinstance(value, dict):
        # JCS sorts by UTF-16 code units, which is what the UTF-16-BE bytes compare as.
        keys = sorted(value.keys(), key=lambda key: key.encode("utf-16-be"))
        members = (f"{_canonical_string(key)}:{canonical_json(value[key])}" for key in keys)
        return "{" + ",".join(members) + "}"
    raise EngineError(f"canonical JSON refuses {type(value).__name__}")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def canonical_hash(value: object) -> str:
    return sha256_hex(canonical_json(value))


# --- exact decimals ----------------------------------------------------------


def significant_digits(text: str) -> int:
    """Digits that carry the value (EXPR-11.1.1): padded zeros are not precision."""
    digits = text.lstrip("-").replace(".", "").lstrip("0").rstrip("0")
    return len(digits) or 1


def decimal_of(text: str) -> Decimal:
    if not isinstance(text, str) or not DECIMAL_TEXT.match(text) or text == "-0":
        raise EngineError(f"not canonical decimal text: {text!r}")
    if significant_digits(text) > DECIMAL_PRECISION:
        raise EngineError("decimal exceeds 34 significant digits")
    return Decimal(text)


def decimal_text(value: Decimal) -> str:
    if value == 0:
        return "0"
    require_exponent_budget(value)
    text = format(value, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    if significant_digits(text) > DECIMAL_PRECISION:
        raise EngineError("exact result carries more than 34 significant digits")
    return text


def add_decimals(left: str, right: str) -> str:
    with localcontext() as context:
        context.prec = addition_precision(left, right)
        return decimal_text(Decimal(left) + Decimal(right))


def sum_decimals(values: list[str]) -> str:
    with localcontext() as context:
        context.prec = addition_precision(*values)
        total = Decimal(0)
        for value in values:
            total += Decimal(stored_decimal_text_argument(value, "sum"))
            # `sum` is a running fold: an over-budget intermediate refuses before a later
            # operand can cancel it, exactly as the runtime's numeric zero-seeded fold does.
            decimal_text(total)
        return decimal_text(total)


# --- money -------------------------------------------------------------------


def money_of(value: object) -> dict:
    if not isinstance(value, dict) or sorted(value) != ["currency", "minor", "scale"]:
        raise EngineError("money must declare exactly minor, currency and scale")
    minor, currency, scale = value["minor"], value["currency"], value["scale"]
    if not isinstance(minor, str) or not DECIMAL_TEXT.match(minor) or "." in minor or minor == "-0":
        raise EngineError("money minor must be a canonical integer string")
    if not isinstance(currency, str) or not CURRENCY_CODE.match(currency):
        raise EngineError("money currency must be three upper-case letters")
    if not isinstance(scale, int) or not 0 <= scale <= 6:
        raise EngineError("money scale must be an integer 0..6")
    return {"minor": minor, "currency": currency, "scale": scale}


def same_money_spelling(left: dict, right: dict) -> None:
    """Refuse two money spellings that differ (`EXPR-12.1.3`): one currency and one scale."""
    if left["currency"] != right["currency"] or left["scale"] != right["scale"]:
        raise EngineError(
            "money operands differ in currency or scale: "
            f"{left['currency']}/{left['scale']} and {right['currency']}/{right['scale']}"
        )


def money_add(left: dict, right: dict) -> dict:
    left, right = money_of(left), money_of(right)
    same_money_spelling(left, right)
    return {
        "minor": add_decimals(left["minor"], right["minor"]),
        "currency": left["currency"],
        "scale": left["scale"],
    }


def money_sub(left: dict, right: dict) -> dict:
    left, right = money_of(left), money_of(right)
    same_money_spelling(left, right)
    return {
        "minor": add_decimals(left["minor"], f"-{right['minor']}"),
        "currency": left["currency"],
        "scale": left["scale"],
    }


def money_from_minor(minor: str, currency: str, scale: int, mode: str) -> dict:
    if mode not in ROUNDING_MODES:
        raise EngineError(f"unknown rounding mode {mode}")
    if not isinstance(currency, str) or not CURRENCY_CODE.match(currency):
        raise EngineError("money currency must be three upper-case letters")
    if not isinstance(scale, int) or not 0 <= scale <= 6:
        raise EngineError("money scale must be an integer 0..6")
    rounded = quantized(decimal_of(minor), Decimal(1), ROUNDING_MODES[mode])
    return {"minor": decimal_text(rounded), "currency": currency, "scale": scale}


# --- closed-record primitives --------------------------------------------------

#: The members of each primitive whose value is a closed record, with the domain each states.
#:
#: A copy of the published contract's `$defs` in `spec/metaschema/schema.v1.json`, the way this
#: script already carries the diagnostic severities and the result domains: the oracle imports
#: no generated module, so the table is transcribed and a member read it states wrongly fails a
#: `python` vector. An intrinsic member is not a field of the record: `f_fee.currency` reads the
#: money value's member, and `[CANON-3.1.2]` hashes the field once.
INTRINSIC_MEMBERS = {
    "money": {
        "minor": {"primitive": "decimal"},
        "currency": {"primitive": "string"},
        "scale": {"primitive": "integer"},
    },
    "media_ref": {
        "id": {"primitive": "string"},
        "sha256": {"primitive": "string"},
        "mime": {"primitive": "string"},
        "byteSize": {"primitive": "integer"},
        "capturedAt": {"primitive": "instant"},
        "geo": {
            "primitive": "record",
            "fields": [
                {"fieldId": "lat", "primitive": "decimal"},
                {"fieldId": "lon", "primitive": "decimal"},
                {"fieldId": "accuracyM", "primitive": "decimal"},
            ],
        },
        "source": {"primitive": "string"},
        "tags": {"primitive": "array"},
        "status": {"primitive": "string"},
    },
    "signature_ref": {
        "id": {"primitive": "string"},
        "mediaRefId": {"primitive": "string"},
        "signerRole": {"primitive": "string"},
        "signedAt": {"primitive": "instant"},
        "schemaVersion": {"primitive": "integer"},
        "coveredTargets": {"primitive": "array"},
        "dataHash": {"primitive": "string"},
        "status": {"primitive": "string"},
    },
    "quantity": {
        "value": {"primitive": "decimal"},
        "unit": {"primitive": "string"},
    },
    "timeslot": {
        "slotId": {"primitive": "string"},
        "localDate": {"primitive": "date"},
        "start": {"primitive": "instant"},
        "end": {"primitive": "instant"},
    },
    "duration": {
        "amount": {"primitive": "integer"},
        "unit": {"primitive": "string"},
    },
    "address": {
        "line1": {"primitive": "string"},
        "line2": {"primitive": "string"},
        "city": {"primitive": "string"},
        "region": {"primitive": "string"},
        "postalCode": {"primitive": "string"},
        "country": {"primitive": "string"},
    },
    "coordinate": {
        "latitude": {"primitive": "decimal"},
        "longitude": {"primitive": "decimal"},
        "accuracy": {"primitive": "decimal"},
    },
}


def intrinsic_member(declaration: dict, segment: str) -> dict | None:
    """One intrinsic member of a closed-record primitive, or `None` when it has none."""
    members = INTRINSIC_MEMBERS.get(declaration.get("primitive"), {})
    shape = members.get(segment)
    return None if shape is None else {"fieldId": segment, **shape}


# --- measured arithmetic ------------------------------------------------------

#: The primitives whose value names a unit or a scale (`EXPR-11.1.14`).
MEASURED_DOMAINS = ("money", "quantity", "duration")


def measured_kind(value: object) -> str | None:
    """The measured domain a decided operand names, or `None` for a bare value.

    The member set is the domain: a money is `{minor, currency, scale}`, a quantity is
    `{value, unit}` and a duration is `{amount, unit}` (`MODEL-2.1.15`, `MODEL-2.1.21`,
    `MODEL-2.1.24`), and the wire profile admits no other member.
    """
    if not isinstance(value, dict):
        return None
    members = set(value)
    if members == {"minor", "currency", "scale"}:
        return "money"
    if members == {"value", "unit"}:
        return "quantity"
    if members == {"amount", "unit"}:
        return "duration"
    return None


def quantity_of(value: object) -> dict:
    """A quantity's amount and unit, refusing a record that states another shape."""
    if measured_kind(value) != "quantity":
        raise EngineError("quantity must declare exactly value and unit")
    return {
        "value": stored_decimal_text_argument(value["value"], "quantity"),
        "unit": string_argument(value["unit"], "quantity"),
    }


def duration_of(value: object) -> dict:
    """A duration's amount and unit, refusing a record that states another shape."""
    if measured_kind(value) != "duration":
        raise EngineError("duration must declare exactly amount and unit")
    return {
        "amount": integer_argument(value["amount"], "duration"),
        "unit": string_argument(value["unit"], "duration"),
    }


def measured_of(value: object) -> dict:
    """One measured value normalised to the members its domain declares."""
    kind = measured_kind(value)
    if kind == "money":
        return money_of(value)
    if kind == "quantity":
        return quantity_of(value)
    if kind == "duration":
        return duration_of(value)
    raise EngineError("a measured value names one domain")


def unit_refusal(op: str, left: str, right: str) -> str:
    """The one sentence a squared or unnamed unit is refused with (`EXPR-11.1.14`)."""
    if op == "*":
        return (
            f"`*` cannot name the unit of {left} × {right}; multiply by a unit-less number "
            "(a quantity's q.value is one), or divide two values of one unit to get a plain ratio"
        )
    return (
        f"`/` cannot name the unit of {left} ÷ {right}; divide a measured value by a unit-less "
        "number to scale it (a quantity's q.value is one), or divide two values of one unit to "
        "get a plain ratio"
    )


def measured_add(op: str, left: object, right: object) -> dict:
    """`+` and `-` over one measured domain (`EXPR-12.1.3`, `MODEL-2.1.21`, `MODEL-2.1.24`).

    One domain and one spelling: a mismatch the values state is `ENGINE_ERROR`, never a
    conversion, because v1 defines no unit conversion.
    """
    kind = measured_kind(left)
    if kind is None or measured_kind(right) != kind:
        raise EngineError(f"`{op}` requires operands of one domain")
    if kind == "money":
        return money_add(left, right) if op == "+" else money_sub(left, right)
    if kind == "quantity":
        first, second = quantity_of(left), quantity_of(right)
        if first["unit"] != second["unit"]:
            raise EngineError(
                f"quantity operands differ in unit: {first['unit']} and {second['unit']}; "
                "v1 defines no unit conversion"
            )
        with localcontext() as context:
            context.prec = addition_precision(first["value"], second["value"])
            first_value, second_value = Decimal(first["value"]), Decimal(second["value"])
            total = first_value + second_value if op == "+" else first_value - second_value
        return {"value": decimal_text(total), "unit": first["unit"]}
    first, second = duration_of(left), duration_of(right)
    if first["unit"] != second["unit"]:
        raise EngineError(
            f"`{op}` joins one duration unit, got {first['unit']} and {second['unit']}"
        )
    total = first["amount"] + second["amount"] if op == "+" else first["amount"] - second["amount"]
    if op == "+" and total > MAX_SAFE_INTEGER:
        raise EngineError("duration sum overflows the canonical range")
    if total < 0:
        raise EngineError("a duration cannot be negative")
    return {"amount": total, "unit": first["unit"]}


def round_half_up(value: Fraction) -> int:
    """The nearest whole number with ties away from zero, the language's `half_up` mode."""
    negative = value < 0
    magnitude = -value if negative else value
    whole = magnitude.numerator // magnitude.denominator
    if magnitude - whole >= Fraction(1, 2):
        whole += 1
    return -whole if negative else whole


def measured_scaled(value: object, factor: object, op: str) -> dict:
    """`measured * number` and `measured / number` keep the domain (`EXPR-11.1.14`).

    A money result is rounded once to its declared scale with `half_up` (`EXPR-12.1.8`); a
    quantity keeps its exact amount and a duration answers a whole number of its unit.
    """
    kind = measured_kind(value)
    if kind is None:
        raise EngineError(f"`{op}` requires a measured operand")
    factor_text = stored_decimal_text_argument(factor, op)
    if Decimal(factor_text) == 0 and op == "/":
        # Money and duration use the runtime's rounded-division door; quantity uses `/`'s.
        raise EngineError("divisor is zero" if kind in ("money", "duration") else "/ divisor is zero")
    if kind == "money":
        money = money_of(value)
        minor_text = stored_decimal_text_argument(money["minor"], op)
        factor_value = Fraction(Decimal(factor_text))
        if op == "*":
            # Multiplication is an exact decimal operation before the money result rounds.
            # Its own result budget therefore applies to the product, not just to the rounded
            # minor amount; wide operands remain legal when that product itself fits.
            product = multiply_decimal_operands(minor_text, factor_text)
            exact = Fraction(Decimal(product))
        else:
            # One rounding from the exact rational: dividing at 34 digits and then rounding to a
            # whole minor unit would round twice (`EXPR-11.1.14`, `EXPR-12.1.8`).
            exact = Fraction(Decimal(minor_text)) / factor_value
        rounded = decimal_text(Decimal(round_half_up(exact)))
        return money_from_minor(rounded, money["currency"], money["scale"], "half_up")
    if kind == "quantity":
        quantity = quantity_of(value)
        if op == "*":
            amount = multiply_decimal_operands(quantity["value"], factor_text)
        else:
            amount = divide_decimal(quantity["value"], factor_text)
        return {"value": amount, "unit": quantity["unit"]}
    duration = duration_of(value)
    if op == "*":
        product = multiply_decimal_operands(str(duration["amount"]), factor_text)
        exact = Fraction(Decimal(product))
    else:
        exact = Fraction(duration["amount"]) / Fraction(Decimal(factor_text))
    rounded = round_half_up(exact)
    if rounded < 0 or rounded > MAX_SAFE_INTEGER:
        raise EngineError("a duration result must be a non-negative whole number")
    return {"amount": rounded, "unit": duration["unit"]}


def measured_ratio(left: object, right: object, kind: str) -> str:
    """Two measured values of one domain answer the bare decimal ratio (`EXPR-12.1.8`)."""
    if kind == "money":
        return money_ratio(left, right)
    if kind == "quantity":
        first, second = quantity_of(left), quantity_of(right)
        if first["unit"] != second["unit"]:
            raise EngineError(
                f"quantity operands differ in unit: {first['unit']} and {second['unit']}; "
                "v1 defines no unit conversion"
            )
        return divide_decimal(first["value"], second["value"])
    first, second = duration_of(left), duration_of(right)
    if first["unit"] != second["unit"]:
        raise EngineError(
            f"`/` divides one duration unit, got {first['unit']} and {second['unit']}"
        )
    if second["amount"] == 0:
        raise EngineError("/ divisor is zero")
    return divide_decimal(str(first["amount"]), str(second["amount"]))


# --- civil dates (Hinnant) ----------------------------------------------------


def is_leap_year(year: int) -> bool:
    return (year % 4 == 0 and year % 100 != 0) or year % 400 == 0


def days_in_month(year: int, month: int) -> int:
    if month == 2:
        return 29 if is_leap_year(year) else 28
    return [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]


def parse_plain_date(text: str) -> tuple[int, int, int]:
    match = PLAIN_DATE.match(text) if isinstance(text, str) else None
    if match is None:
        raise EngineError(f"not a plain date: {text!r}")
    year, month, day = (int(part) for part in match.groups())
    if not 1 <= month <= 12 or not 1 <= day <= days_in_month(year, month):
        raise EngineError(f"not a civil date: {text!r}")
    return year, month, day


def days_from_civil(year: int, month: int, day: int) -> int:
    shifted = year - (1 if month <= 2 else 0)
    era = shifted // 400
    year_of_era = shifted - era * 400
    day_of_year = (153 * (month + (-3 if month > 2 else 9)) + 2) // 5 + day - 1
    day_of_era = year_of_era * 365 + year_of_era // 4 - year_of_era // 100 + day_of_year
    return era * 146097 + day_of_era - 719468


def civil_from_days(days: int) -> tuple[int, int, int]:
    shifted = days + 719468
    era = shifted // 146097
    day_of_era = shifted - era * 146097
    year_of_era = (
        day_of_era - day_of_era // 1460 + day_of_era // 36524 - day_of_era // 146097
    ) // 365
    year = year_of_era + era * 400
    day_of_year = day_of_era - (365 * year_of_era + year_of_era // 4 - year_of_era // 100)
    month_prime = (5 * day_of_year + 2) // 153
    day = day_of_year - (153 * month_prime + 2) // 5 + 1
    month = month_prime + (3 if month_prime < 10 else -9)
    return year + (1 if month <= 2 else 0), month, day


MAX_YEAR = 9999


def format_plain_date(year: int, month: int, day: int) -> str:
    if not 0 <= year <= MAX_YEAR:
        raise EngineError(f"civil date year {year} is outside 0..{MAX_YEAR}")
    return f"{year:04d}-{month:02d}-{day:02d}"


def add_days(text: str, amount: int) -> str:
    year, month, day = parse_plain_date(text)
    return format_plain_date(*civil_from_days(days_from_civil(year, month, day) + amount))


def add_months(text: str, amount: int) -> str:
    year, month, day = parse_plain_date(text)
    index = year * 12 + (month - 1) + amount
    target_year = index // 12
    target_month = index - target_year * 12 + 1
    return format_plain_date(target_year, target_month, min(day, days_in_month(target_year, target_month)))


def add_years(text: str, amount: int) -> str:
    """`EXPR-13.1.9`: shift the year, clamping the day to the target month's length."""
    year, month, day = parse_plain_date(text)
    target_year = year + amount
    return format_plain_date(target_year, month, min(day, days_in_month(target_year, month)))


def is_plain_date(text: object) -> bool:
    """Whether the text is a canonical civil date (`EXPR-13.1.13`)."""
    match = PLAIN_DATE.match(text) if isinstance(text, str) else None
    if match is None:
        return False
    year, month, day = (int(part) for part in match.groups())
    return 1 <= month <= 12 and 1 <= day <= days_in_month(year, month)


def date_component(text: object, op: str) -> int:
    """`year`/`month`/`day`/`weekday` of a civil date (`EXPR-13.1.12`).

    The weekday is ISO 8601 with Monday `1` through Sunday `7`; the answer is computed from
    the civil fields, never from the clock.
    """
    year, month, day = parse_plain_date(string_argument(text, op))
    if op == "year":
        return year
    if op == "month":
        return month
    if op == "day":
        return day
    if op == "weekday":
        # 1970-01-01 is day 0 and a Thursday, which is ISO weekday 4.
        return (days_from_civil(year, month, day) + 3) % 7 + 1
    raise EngineError(f"unknown date component {op}")


def days_between(first: str, second: str) -> int:
    a = days_from_civil(*parse_plain_date(first))
    b = days_from_civil(*parse_plain_date(second))
    return b - a


def months_between(first: str, second: str) -> int:
    """`EXPR-13.1.4`: whole clamped months, so 2026-01-31 -> 2026-02-28 is one month."""
    forward = days_between(first, second) > 0
    start, end = (first, second) if forward else (second, first)
    start_year, start_month, start_day = parse_plain_date(start)
    end_year, end_month, end_day = parse_plain_date(end)
    months = (end_year - start_year) * 12 + (end_month - start_month)
    if months != 0:
        landing_day = min(start_day, days_in_month(end_year, end_month))
        if end_day < landing_day:
            months -= 1
    return months if forward else -months


# --- comparisons --------------------------------------------------------------


def is_decimal_text(value: object) -> bool:
    return isinstance(value, str) and bool(DECIMAL_TEXT.match(value)) and value != "-0"


#: The fixed result domain of a built-in whose type does not depend on its operands
#: (EXPR-6.1.9, EXPR-6.1.10). A type-parameterised built-in has no entry.
RESULT_DOMAINS = {
    "to_decimal": "decimal",
    "parse_integer": "integer",
    "parse_decimal": "decimal",
    "round": "decimal",
    "round_up": "decimal",
    "round_down": "decimal",
    "round_even": "decimal",
    "money_minor": "decimal",
    "len": "integer",
    "days_between": "integer",
    "months_between": "integer",
    "minutes_between": "integer",
    "add_minutes": "instant",
    "money_scale": "integer",
    "year": "integer",
    "month": "integer",
    "day": "integer",
    "weekday": "integer",
    "index_of": "integer",
    "ceil": "integer",
    "floor": "integer",
    "duration_minutes": "integer",
    "duration_seconds": "integer",
    "avg": "decimal",
    "median": "decimal",
    "replace": "string",
    "substring": "string",
    "join": "string",
    "concat": "string",
    "lower": "string",
    "upper": "string",
    "trim": "string",
    "to_string": "string",
    "money_currency": "string",
    "digest": "string",
    "starts_with": "boolean",
    "ends_with": "boolean",
    "contains": "boolean",
    "between": "boolean",
    "ascii_match": "boolean",
    "is_email": "boolean",
    "is_phone": "boolean",
    "is_url": "boolean",
    "in": "boolean",
    "is_unique": "boolean",
    "all": "boolean",
    "any": "boolean",
    "present": "boolean",
    "absent": "boolean",
    "empty": "boolean",
    "is_relevant": "boolean",
    "in_set": "boolean",
    "has_cap": "boolean",
    "rule_ok": "boolean",
    "rule_ok_in": "boolean",
    "no_blocking": "boolean",
    "money_from_minor": "money",
    "add_days": "date",
    "add_months": "date",
    "add_years": "date",
    "parse_date": "date",
    "start_of_day": "instant",
    "civil_date": "date",
    "parse_instant": "instant",
    # The arithmetic operators with a result domain stated by `EXPR-6.1.4`.
    "/": "decimal",
    "%": "integer",
    "//": "integer",
}


def is_numeric_operand(value: object, domain: str | None) -> bool:
    """Whether an operand is numeric (EXPR-5.1.10): the stated domain decides."""
    if value is None:
        return False
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    if domain in ("integer", "decimal"):
        return True
    if domain is not None:
        return False
    return is_decimal_text(value)


def domains_differ(left: str | None, right: str | None) -> bool:
    return left is not None and right is not None and left != right


def numeric(value: object) -> Decimal:
    if isinstance(value, bool):
        raise EngineError("operand is not numeric")
    if isinstance(value, int):
        return Decimal(value)
    if isinstance(value, str):
        return decimal_of(value)
    raise EngineError("operand is not numeric")


def wire_equals(left: object, right: object) -> bool:
    if isinstance(left, list) or isinstance(right, list):
        if not isinstance(left, list) or not isinstance(right, list) or len(left) != len(right):
            return False
        return all(wire_equals(a, b) for a, b in zip(left, right))
    if isinstance(left, bool) or isinstance(right, bool):
        return left is right
    if left is None or right is None:
        return left is None and right is None
    if isinstance(left, dict) or isinstance(right, dict):
        if not isinstance(left, dict) or not isinstance(right, dict):
            return False
        return sorted(left) == sorted(right) and all(wire_equals(left[k], right[k]) for k in left)
    return left == right


def values_equal(left: object, right: object, left_domain: str | None, right_domain: str | None) -> bool:
    if is_numeric_operand(left, left_domain) and is_numeric_operand(right, right_domain):
        return numeric(left) == numeric(right)
    if domains_differ(left_domain, right_domain):
        return False
    return wire_equals(left, right)


def compare_values(
    op: str,
    left: object,
    right: object,
    left_domain: str | None = None,
    right_domain: str | None = None,
) -> bool:
    if op == "==":
        return values_equal(left, right, left_domain, right_domain)
    if op == "!=":
        return not values_equal(left, right, left_domain, right_domain)
    both_numeric = is_numeric_operand(left, left_domain) and is_numeric_operand(right, right_domain)
    if both_numeric:
        order = (numeric(left) > numeric(right)) - (numeric(left) < numeric(right))
    elif isinstance(left, str) and isinstance(right, str):
        order = (left > right) - (left < right)
    elif isinstance(left, dict) and isinstance(right, dict):
        l, r = money_of(left), money_of(right)
        same_money_spelling(l, r)
        order = (int(l["minor"]) > int(r["minor"])) - (int(l["minor"]) < int(r["minor"]))
    else:
        raise EngineError(f"operands of {op} are not comparable")
    return {"<": order < 0, "<=": order <= 0, ">": order > 0, ">=": order >= 0}[op]


# --- compiled expression evaluation ------------------------------------------


# --- one built-in's operands --------------------------------------------------

#: The phrase a propagation scan returns when no operand decided the result.
_NOT_PROPAGATED = object()
#: The phrase a binder lookup returns when no comprehension binds the name.
_NOT_BOUND = object()


def bound_member(value: object, segments: list[str]) -> object:
    """One member of a comprehension-bound value (`EXPR-10.1.2`).

    A path that starts at a binder names the element the comprehension is visiting, so its
    members are read from that value rather than from the record. A member of the empty value
    lifts to `UNKNOWN`, while the empty value itself is the decided absence a boundary states.
    """
    current = value
    for segment in segments:
        if current is ABSENT:
            return ABSENT
        if isinstance(current, Undetermined):
            return current
        if current is None:
            return UNKNOWN
        if not isinstance(current, dict) or segment not in current:
            return ABSENT
        current = current[segment]
    return current


def common_primitive(domains: list) -> str | None:
    """The one primitive a member list states (`EXPR-6.1.6`); `integer` and `decimal` widen."""
    stated = [domain for domain in domains if domain is not None]
    if not stated:
        return None
    if all(domain in ("integer", "decimal") for domain in stated):
        return "decimal" if len(set(stated)) > 1 else stated[0]
    return stated[0] if all(domain == stated[0] for domain in stated) else None


def propagated(args: list) -> object:
    """The undetermined operand that decides the result, or `_NOT_PROPAGATED`.

    `null` is the authored empty value and lifts to `UNKNOWN`, and `UNKNOWN` wins over
    `DEFERRED` (`EXPR-5.1.7`, `EXPR-5.1.9`), so one scan states both rules.
    """
    deferred: object = _NOT_PROPAGATED
    for arg in args:
        if arg is None:
            return UNKNOWN
        if isinstance(arg, Undetermined):
            if arg is UNKNOWN:
                return arg
            deferred = arg
    return deferred


def fold_undetermined(current: object, candidate: Undetermined) -> Undetermined:
    """`UNKNOWN` wins over `DEFERRED` however the two arrive (`EXPR-5.1.9`)."""
    if isinstance(current, Undetermined) and current is UNKNOWN:
        return UNKNOWN
    if candidate is UNKNOWN:
        return UNKNOWN
    if isinstance(current, Undetermined):
        return current
    return candidate


def string_argument(value: object, op: str) -> str:
    if not isinstance(value, str):
        raise EngineError(f"{op} requires a text operand")
    return value


def integer_argument(value: object, op: str) -> int:
    if isinstance(value, bool):
        raise EngineError(f"{op} requires an integer operand")
    if isinstance(value, int) and abs(value) <= MAX_SAFE_INTEGER:
        return value
    if isinstance(value, str) and INTEGER_TEXT.match(value) and value != "-0":
        parsed = int(value)
        if abs(parsed) <= MAX_SAFE_INTEGER:
            return parsed
    raise EngineError(f"{op} requires an integer operand")


def decimal_text_argument(value: object, op: str) -> str:
    """Exact canonical decimal text for an operand (`EXPR-11.1.1`)."""
    if isinstance(value, bool):
        raise EngineError(f"{op} requires a decimal operand")
    if isinstance(value, int):
        if abs(value) > MAX_SAFE_INTEGER:
            raise EngineError(f"{op} requires an exact decimal operand")
        return str(value)
    if isinstance(value, str):
        decimal_of(value)
        return value
    raise EngineError(f"{op} requires a decimal operand")


def stored_decimal_text_argument(value: object, op: str) -> str:
    """A stored decimal operand, whose width is not the result's 34-digit budget.

    The wire admits canonical decimal text wider than an arithmetic result. Arithmetic holds
    the operand exactly and applies the precision budget to the result (`EXPR-11.1.2`), so a
    cancelling subtraction is legal even when each operand is wider than 34 digits.
    """
    if isinstance(value, bool):
        raise EngineError(f"{op} requires a decimal operand")
    if isinstance(value, int):
        if abs(value) > MAX_SAFE_INTEGER:
            raise EngineError(f"{op} requires an exact decimal operand")
        return str(value)
    if not isinstance(value, str) or not DECIMAL_TEXT.match(value) or value == "-0":
        raise EngineError(f"{op} requires a decimal operand")
    require_exponent_budget(Decimal(value))
    return value


def scale_argument(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= DECIMAL_PRECISION:
        raise EngineError("places out of range")
    return value


def require_exponent_budget(value: Decimal) -> Decimal:
    """Refuse a magnitude outside the representable exponent range (`EXPR-11.1.2`).

    The range is stated for the leading digit's exponent: `-4096 <= e <= 4095`, so the widest
    admitted magnitude has 4,096 integer or fraction digits and `pow(10, 4096)` is refused.
    """
    if value != 0 and not -4096 <= value.adjusted() <= 4095:
        raise EngineError("decimal magnitude exceeds 4096 digits before or after the point")
    return value


def quantized(value: Decimal, quantum: Decimal, rounding: str) -> Decimal:
    """`value` rounded once to `quantum` with `rounding`; the context cannot truncate digits."""
    width = arithmetic_precision(*(format(magnitude, "f") for magnitude in (value, quantum)))
    with localcontext() as context:
        context.prec = width
        return value.quantize(quantum, rounding=rounding)


def arithmetic_precision(*texts: str) -> int:
    """A working precision that holds every operand in full, plus guard digits.

    A quotient's rounding decision reads digits the operands do not state, so the precision
    is the widest operand times a fixed guard rather than the operand width alone.
    """
    return max([DECIMAL_PRECISION, *(significant_digits(text) for text in texts)]) * 8


def addition_precision(*texts: str) -> int:
    """Enough digits for an exact sum across the operands' whole exponent span.

    Significant-digit width alone is not enough for addition: `1 + 0.00…01` must keep the
    distant final digit so the result budget can refuse it rather than rounding the sum to `1`.
    """
    values = [Decimal(text) for text in texts]
    highest = max((value.adjusted() for value in values if value != 0), default=0)
    lowest = min((value.as_tuple().exponent for value in values), default=0)
    # A fold of n values can carry by ceil(log10(n)) digits, not only the one digit a pair
    # can gain. Keeping that carry is part of holding the exact running total.
    carry = len(str(max(1, len(values))))
    return max(DECIMAL_PRECISION, highest - lowest + carry + 1)


#: The named roundings of `EXPR-11.1.4`: the function's name is the policy, never an argument.
NAMED_ROUNDINGS = {
    "round": ROUND_HALF_UP,
    "round_up": ROUND_UP,
    "round_down": ROUND_DOWN,
    "round_even": ROUND_HALF_EVEN,
}


def round_decimal(op: str, text: str, places: int) -> str:
    """`round`/`round_up`/`round_down`/`round_even` to `places` fraction digits.

    `round` is nearest with ties away from zero (Excel's ROUND), `round_up` away from zero,
    `round_down` toward zero and `round_even` to the nearest even last digit; `places` is an
    integer `0..34` and the result is never negative zero (`EXPR-11.1.4`, `EXPR-11.1.3`).
    """
    quantum = Decimal(1).scaleb(-places)
    return decimal_text(quantized(decimal_of(text), quantum, NAMED_ROUNDINGS[op]))


def multiply_decimal_operands(left: str, right: str) -> str:
    """The exact product of two stored decimals, held to the operation's result budget."""
    with localcontext() as context:
        context.prec = arithmetic_precision(left, right)
        return decimal_text(Decimal(left) * Decimal(right))


def divide_decimal(dividend: str, divisor: str) -> str:
    """`/`: the quotient at 34 significant digits, rounded once with `half_even`.

    The quotient is computed at the language's precision whatever the operands' widths, and
    an exactly terminating quotient is returned exactly; a quotient outside the exponent
    budget of `EXPR-11.1.2` is an engine error (`EXPR-11.1.5`).
    """
    if Decimal(divisor) == 0:
        raise EngineError("/ divisor is zero")
    with localcontext() as context:
        context.prec = DECIMAL_PRECISION
        context.rounding = ROUND_HALF_EVEN
        quotient = Decimal(dividend) / Decimal(divisor)
    return decimal_text(require_exponent_budget(quotient))


def money_ratio(left: dict, right: dict) -> str:
    """`money / money`: the decimal ratio of the minor units (`EXPR-12.1.8`)."""
    left, right = money_of(left), money_of(right)
    same_money_spelling(left, right)
    return divide_decimal(left["minor"], right["minor"])


def integer_power(base: int, exponent: int) -> int:
    """An integer base's power by repeated squaring (`EXPR-11.1.8`, `EXPR-11.1.10`)."""
    if exponent == 0:
        return 1
    if base in (0, 1):
        return base
    if base == -1:
        return -1 if exponent % 2 else 1
    result = 1
    remaining = exponent
    factor = base
    while remaining:
        if remaining & 1:
            result *= factor
            if abs(result) > MAX_SAFE_INTEGER:
                raise EngineError("integer result is outside the canonical range")
        remaining >>= 1
        if remaining:
            factor *= factor
            if abs(factor) > MAX_SAFE_INTEGER:
                raise EngineError("integer result is outside the canonical range")
    return result


def instant_milliseconds(text: str) -> int:
    """Whole milliseconds from the epoch to one canonical instant (`EXPR-13.1.4`)."""
    match = INSTANT_TEXT.match(text) if isinstance(text, str) else None
    if match is None:
        raise EngineError("instant must be YYYY-MM-DDTHH:mm:ss.sssZ")
    year, month, day, hour, minute, second, millisecond = (int(part) for part in match.groups())
    if hour > 23 or minute > 59 or second > 59:
        raise EngineError("instant must be a civil date and clock")
    days = days_from_civil(*parse_plain_date(format_plain_date(year, month, day)))
    return (
        days * 86400000
        + hour * 3600000
        + minute * 60000
        + second * 1000
        + millisecond
    )


def add_minutes(text: str, amount: int) -> str:
    """`add_minutes`: exact whole-minute shift on the four-digit year range."""
    shifted = instant_milliseconds(text) + amount * 60000
    first = instant_milliseconds("0000-01-01T00:00:00.000Z")
    last = instant_milliseconds(f"{MAX_YEAR:04d}-12-31T23:59:59.999Z")
    if shifted < first or shifted > last:
        raise EngineError("instant result is outside the four-digit year range")
    days, rest = divmod(shifted, 86400000)
    year, month, day = civil_from_days(days)
    hour, rest = divmod(rest, 3600000)
    minute, rest = divmod(rest, 60000)
    second, millisecond = divmod(rest, 1000)
    return (
        f"{year:04d}-{month:02d}-{day:02d}T{hour:02d}:{minute:02d}:{second:02d}.{millisecond:03d}Z"
    )


def is_instant(text: object) -> bool:
    """Whether the text is a canonical instant and a real civil date and clock (`EXPR-13.1.14`)."""
    match = INSTANT_TEXT.match(text) if isinstance(text, str) else None
    if match is None:
        return False
    year, month, day, hour, minute, second, millisecond = (
        int(part) for part in match.groups()
    )
    if hour > 23 or minute > 59 or second > 59:
        return False
    return is_plain_date(f"{year:04d}-{month:02d}-{day:02d}") and millisecond <= 999


def start_of_day(text: object) -> str:
    """`EXPR-13.1.10`: the UTC midnight of the civil date the instant falls on."""
    value = string_argument(text, "start_of_day")
    if not is_instant(value):
        raise EngineError("start_of_day requires a canonical instant")
    return value[:10] + "T00:00:00.000Z"


def civil_date(text: object) -> str:
    """`EXPR-13.1.10`: the UTC civil date the instant falls on."""
    value = string_argument(text, "civil_date")
    if not is_instant(value):
        raise EngineError("civil_date requires a canonical instant")
    return value[:10]


#: The units a `duration` states its amount in (`MODEL-2.1.24`).
DURATION_SECONDS = {"seconds": 1, "minutes": 60, "hours": 3600}


def duration_seconds(value: object, op: str) -> int:
    """`duration_minutes`/`duration_seconds` (`EXPR-13.1.11`), exact or refused."""
    if not isinstance(value, dict) or sorted(value) != ["amount", "unit"]:
        raise EngineError(f"{op} requires a duration of one amount and unit")
    amount, unit = value["amount"], value["unit"]
    if isinstance(amount, bool) or not isinstance(amount, int) or amount < 0:
        raise EngineError(f"{op} requires a whole amount of at least zero")
    if unit not in DURATION_SECONDS:
        raise EngineError(f"{op} requires a duration unit")
    seconds = safe_integer(amount * DURATION_SECONDS[unit])
    if op == "duration_seconds":
        return seconds
    if seconds % 60 != 0:
        raise EngineError("a duration that is not whole minutes cannot answer minutes")
    return seconds // 60


def minutes_between(first: str, second: str) -> int:
    """Signed whole minutes from one instant to another, truncated toward zero."""
    difference = instant_milliseconds(second) - instant_milliseconds(first)
    minutes = abs(difference) // 60000
    return 0 if minutes == 0 else (minutes if difference > 0 else -minutes)


def seconds_since_midnight(text: object) -> int:
    """The seconds a canonical local time names (`MODEL-2.1.23`).

    A time is a civil clock reading, not an instant: `HH:MM` is canonical exactly when the
    seconds are zero, so `09:00:00` is refused rather than read as a second spelling.
    """
    if not isinstance(text, str) or not TIME_TEXT.match(text):
        raise EngineError(
            f"time must be a 24-hour local time of day spelled HH:MM or HH:MM:SS; {text!r} is not"
        )
    parts = text.split(":")
    hours, minutes = int(parts[0]), int(parts[1])
    seconds = int(parts[2]) if len(parts) == 3 else 0
    total = hours * 3600 + minutes * 60 + seconds
    canonical = clock_text(total)
    if canonical != text:
        raise EngineError(f"time {text!r} is not canonical; write {canonical!r}")
    return total


def clock_text(seconds: int) -> str:
    """The canonical spelling of a clock reading already wrapped into one day."""
    hours, rest = divmod(seconds, 3600)
    minutes, seconds = divmod(rest, 60)
    if seconds == 0:
        return f"{hours:02d}:{minutes:02d}"
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def add_minutes_to_time(text: object, amount: int) -> str:
    """`add_minutes` over a time: a whole-minute shift that wraps inside the day."""
    total = (seconds_since_midnight(text) + amount * 60) % SECONDS_PER_DAY
    return clock_text(total)


def minutes_between_times(first: object, second: object) -> int:
    """Whole minutes from one time to another, unwrapped and truncated toward zero.

    `EXPR-13.1.5`: a pair of `time` values is a clock subtraction, so `23:00` to `01:00` is
    negative; a host that means "until tomorrow" adds the day it knows.
    """
    difference = seconds_since_midnight(second) - seconds_since_midnight(first)
    minutes = int(difference / 60)
    return 0 if minutes == 0 else minutes


def is_ascii_digit(text: str) -> bool:
    return len(text) == 1 and "0" <= text <= "9"


def is_host_label(label: str) -> bool:
    if not 1 <= len(label) <= 63 or label.startswith("-") or label.endswith("-"):
        return False
    return all("a" <= c <= "z" or "A" <= c <= "Z" or "0" <= c <= "9" or c == "-" for c in label)


def is_ascii_printable(text: str) -> bool:
    return all("!" <= c <= "~" for c in text)


def is_ascii_letter(text: str) -> bool:
    return len(text) == 1 and ("a" <= text <= "z" or "A" <= text <= "Z")


def is_email_address(text: str) -> bool:
    """`is_email`: an ASCII dot-atom address of at most 254 characters (`EXPR-7.2.2`)."""
    if len(text) > 254 or not is_ascii_printable(text):
        return False
    at = text.find("@")
    if at <= 0 or at != text.rfind("@") or at == len(text) - 1:
        return False
    local, domain = text[:at], text[at + 1 :]
    if len(local) > 64 or local.startswith(".") or local.endswith(".") or ".." in local:
        return False
    atoms = "!#$%&'*+/=?^_`{|}~-"
    for character in local:
        if is_ascii_letter(character) or is_ascii_digit(character) or character == ".":
            continue
        if character not in atoms:
            return False
    if len(domain) > 253:
        return False
    labels = domain.split(".")
    if len(labels) < 2 or not all(is_host_label(label) for label in labels):
        return False
    top_level = labels[-1]
    return len(top_level) >= 2 and all(is_ascii_letter(character) for character in top_level)


def is_e164_phone_number(text: str) -> bool:
    """`is_phone`: a leading `+`, then 1..15 digits, the first non-zero (`EXPR-7.2.3`)."""
    if not 2 <= len(text) <= 16 or text[0] != "+":
        return False
    if not all(is_ascii_digit(character) for character in text[1:]):
        return False
    return text[1] != "0"


def url_port(text: str) -> bool:
    if not 1 <= len(text) <= 5 or not all(is_ascii_digit(character) for character in text):
        return False
    return 1 <= int(text) <= 65535


def is_http_url(text: str) -> bool:
    """`is_url`: an ASCII http(s) URL with a host authority (`EXPR-7.2.4`)."""
    if len(text) > 2048 or not is_ascii_printable(text):
        return False
    if text.startswith("https://"):
        rest = text[len("https://") :]
    elif text.startswith("http://"):
        rest = text[len("http://") :]
    else:
        return False
    authority_end = len(rest)
    for index, character in enumerate(rest):
        if character in "/?#":
            authority_end = index
            break
    authority = rest[:authority_end]
    if authority == "" or "@" in authority:
        return False
    colon = authority.find(":")
    host = authority if colon == -1 else authority[:colon]
    if len(host) > 253 or not all(is_host_label(label) for label in host.split(".")):
        return False
    return colon == -1 or url_port(authority[colon + 1 :])


def translated_pattern(source: str) -> str:
    """The subset pattern as a Python pattern, with the two anchors made absolute.

    The subset (`EXPR-14.1.4`) is a plain regular expression over ASCII with no
    lookaround, no backreference and only the four escapes, so the only translation needed
    is the two anchors, which the subset pins to the boundaries of the subject, and the
    refusal to read a `^` inside a character class as one.
    """
    translated = []
    index = 0
    in_class = False
    while index < len(source):
        character = source[index]
        if character == "\\" and index + 1 < len(source):
            translated.append(source[index : index + 2])
            index += 2
            continue
        if character == "[":
            in_class = True
        elif character == "]":
            in_class = False
        elif not in_class and character == "^":
            translated.append("\\A")
            index += 1
            continue
        elif not in_class and character == "$":
            translated.append("\\Z")
            index += 1
            continue
        translated.append(character)
        index += 1
    return "".join(translated)


def ascii_match(subject: str, source: str) -> bool:
    """`ascii_match`: the bounded ASCII pattern subset, anchored to the whole subject."""
    if not all(ord(character) <= 0x7E for character in source):
        raise EngineError("a pattern must be ASCII")
    if len(source) > 256 or len(subject) > 4096:
        raise EngineError("ascii_match operand exceeds its length cap")
    try:
        return re.fullmatch(translated_pattern(source), subject, re.DOTALL) is not None
    except re.error as error:
        raise EngineError(f"pattern is outside the supported subset: {error}") from error


def key_token(value: object, domain: str | None = None) -> str:
    """The equality token of one element, under the domain its declaration states.

    A string that a `decimal` or `integer` declaration carries is the number it spells, so
    `[1, decimal "1"]` is one value stated twice; an undeclared string keeps its text identity.
    """
    if isinstance(value, bool):
        return "j:" + canonical_json(value)
    if isinstance(value, int):
        return f"n:{value}"
    if isinstance(value, str):
        if domain in ("integer", "decimal"):
            return f"n:{value}"
        return f"s:{value}" if domain is None else f"s:{domain}:{value}"
    return "j:" + canonical_json(value)


def unique_of_elements(
    elements: list,
    domains: list,
    key_segments: list[str] | None,
    key_domain: str | None,
) -> object:
    """Pairwise distinctness under the equality rule of `EXPR-5.1.10` (`EXPR-10.2.5`).

    The answer is a fold, never a decision taken at the first duplicate: an element this
    device cannot decide may still turn a decided `false` into an undetermined answer, so the
    whole list is read before the outcome is chosen and the order elements arrive in cannot
    change it.
    """
    seen: set[str] = set()
    undetermined: object = _NOT_PROPAGATED
    duplicate = False
    for index, element in enumerate(elements):
        if element is ABSENT:
            undetermined = fold_undetermined(undetermined, UNKNOWN)
            continue
        if isinstance(element, Undetermined):
            undetermined = fold_undetermined(undetermined, element)
            continue
        key = element
        domain = domains[index] if index < len(domains) else None
        if key_segments is not None:
            key = member_value(element, key_segments)
            # A key this device does not hold could collide with one it does, so uniqueness is
            # unprovable rather than decided.
            if key is ABSENT:
                undetermined = fold_undetermined(undetermined, UNKNOWN)
                continue
            domain = key_domain
        token = key_token(key, domain)
        if token in seen:
            duplicate = True
        else:
            seen.add(token)
    if isinstance(undetermined, Undetermined):
        return undetermined
    return not duplicate


def member_value(record: object, segments: list[str]) -> object:
    """One member of a record, or `ABSENT` when the walk does not hold it."""
    current = record
    for segment in segments:
        if not isinstance(current, dict) or segment not in current:
            return ABSENT
        current = current[segment]
    return current


def empty_value(value: object) -> object:
    """Whether a decided value has no content (`EXPR-7.2.3`).

    An explicit `null`, empty text and an empty list have none; a zero and a false are values
    the author recorded, so neither is empty.
    """
    if isinstance(value, Undetermined):
        return value
    if value is ABSENT:
        return True
    return value is None or value == "" or (isinstance(value, list) and not value)


def sum_values(op: str, operand: object) -> object:
    """`sum`: one domain across the elements (`EXPR-10.2.2`, `EXPR-6.1.9`, `EXPR-7.2.13`).

    A numeric list answers canonical decimal text, and an empty numeric list answers `0`:
    the sum of no numbers is zero, not an undecided reading. An empty measured list answers
    `UNKNOWN`, because a money names no currency, a quantity no unit and a duration no unit to
    sum into (`MODEL-2.1.21`, `MODEL-2.1.24`). A measured list answers that domain's value and
    refuses a mixed unit or spelling.
    """
    if isinstance(operand, Undetermined):
        return operand
    # An operand that is not a list at all is undetermined rather than empty
    # (`[EXPR-10.1.5]`); only a present `[]` is empty.
    if operand is None:
        return UNKNOWN
    if not isinstance(operand, list):
        raise EngineError(f"{op} requires a list")
    # A null element is a missing reading, so the aggregate is undetermined rather than
    # partial (`EXPR-10.2.3`).
    elements = [UNKNOWN if item is None else item for item in operand]
    if any(isinstance(item, Undetermined) and item.kind == "UNKNOWN" for item in elements):
        return UNKNOWN
    if any(isinstance(item, Undetermined) for item in elements):
        return DEFERRED
    if not elements:
        declared = operand.element_domain if isinstance(operand, ValueList) else None
        return UNKNOWN if declared in MEASURED_DOMAINS else "0"
    if all(isinstance(item, dict) for item in elements):
        total = measured_of(elements[0])
        for item in elements[1:]:
            total = measured_add("+", total, item)
        return total
    if any(isinstance(item, dict) for item in elements):
        raise EngineError(f"{op} requires one domain across its values")
    return sum_decimals([stored_decimal_text_argument(item, op) for item in elements])


def element_sentinel(elements: list) -> Undetermined | None:
    """The undecided element that decides an aggregate, or `None` (`EXPR-10.2.3`).

    `UNKNOWN` beats `DEFERRED`, and an element the record does not hold is a missing
    reading rather than a value. `null` is deliberately not read here: it is a value for
    `first` and `last` and a missing reading for the aggregates that cite `EXPR-10.2.3`, so
    the caller makes that distinction.
    """
    deferred: Undetermined | None = None
    for element in elements:
        if element is ABSENT:
            return UNKNOWN
        if isinstance(element, Undetermined):
            if element is UNKNOWN:
                return UNKNOWN
            deferred = element
    return deferred


def list_values(operand: object, op: str) -> list | Undetermined:
    """A list operand, undetermined when it is not a present list (`EXPR-10.1.5`)."""
    if isinstance(operand, Undetermined):
        return operand
    if operand is None:
        return UNKNOWN
    if not isinstance(operand, list):
        raise EngineError(f"{op} requires a list")
    return operand


def list_domains(values: list) -> list:
    return list(values.domains) if isinstance(values, ValueList) else [None] * len(values)


def list_element_domain(values: list) -> str | None:
    if isinstance(values, ValueList):
        if values.element_domain is not None:
            return values.element_domain
        for domain in values.domains:
            if domain is not None:
                return domain
    return None


def numeric_elements(operand: object, op: str) -> list | Undetermined:
    """The numeric elements of an aggregate, or the sentinel that decides it (`EXPR-10.2.3`)."""
    values = list_values(operand, op)
    if isinstance(values, Undetermined):
        return values
    elements = [UNKNOWN if item is None or item is ABSENT else item for item in values]
    sentinel = element_sentinel(elements)
    return sentinel if sentinel is not None else elements


def fraction_decimal_text(value: Fraction) -> str | None:
    """The canonical decimal text of an exact rational, or `None` when it has none in budget.

    A rational has a finite decimal spelling exactly when its reduced denominator carries no
    prime but `2` and `5`; a spelling that needs more than 34 significant digits is not
    inside the language's budget, and `avg` answers `UNKNOWN` rather than rounding
    (`EXPR-10.2.7`, `EXPR-11.1.2`).
    """
    if value == 0:
        return "0"
    denominator = value.denominator
    twos = fives = 0
    while denominator % 2 == 0:
        denominator //= 2
        twos += 1
    while denominator % 5 == 0:
        denominator //= 5
        fives += 1
    if denominator != 1:
        return None
    scale = max(twos, fives)
    scaled = abs(value.numerator) * 10**scale // value.denominator
    digits = str(scaled).rjust(scale + 1, "0")
    whole, fraction = (digits[:-scale], digits[-scale:]) if scale else (digits, "")
    fraction = fraction.rstrip("0")
    text = ("-" if value < 0 else "") + whole + ("." + fraction if fraction else "")
    return None if significant_digits(text) > DECIMAL_PRECISION else text


def mean_value(operand: object) -> object:
    """`avg`: the exact mean, `UNKNOWN` when it has no exact spelling (`EXPR-10.2.7`)."""
    values = mean_elements(operand, "avg")
    if isinstance(values, Undetermined):
        return values
    if not values:
        return UNKNOWN
    total = sum((Fraction(numeric(value)) for value in values), Fraction(0))
    text = fraction_decimal_text(total / len(values))
    return UNKNOWN if text is None else text


def mean_elements(operand: object, op: str) -> list | Undetermined:
    """The numeric elements of `avg`/`median`, refusing money (`EXPR-10.2.7`, `EXPR-10.2.8`)."""
    values = list_values(operand, op)
    if isinstance(values, Undetermined):
        return values
    if any(isinstance(item, dict) for item in values):
        raise EngineError(f"{op} requires numeric values, got money")
    return numeric_elements(values, op)


def canonical_kind(domain: str | None, values: list) -> str:
    """The order a list's elements state (`EXPR-10.2.14`)."""
    if domain in ("integer", "decimal"):
        return "numeric"
    if domain == "boolean":
        return "boolean"
    if domain in ("string", "date", "instant", "time"):
        return "text"
    if domain == "money":
        return "money"
    if values and all(isinstance(value, bool) for value in values):
        return "boolean"
    if values and all(isinstance(value, int) and not isinstance(value, bool) for value in values):
        return "numeric"
    if values and all(is_decimal_text(value) for value in values):
        return "numeric"
    if all(isinstance(value, str) for value in values):
        return "text"
    raise EngineError("the elements have no canonical order")


def order_key(kind: str, reference: object):
    """A sort key stating the canonical order, refusing an element outside it.

    `EXPR-10.2.13` and `EXPR-10.2.14` order numerics by exact decimal value, text and the
    canonical text of dates and instants by code point, and money within one spelling; an
    element the order cannot place is `ENGINE_ERROR`, never silently last.
    """
    if kind == "numeric":
        return numeric
    if kind == "boolean":
        return lambda value: 1 if value else 0
    if kind == "text":

        def text_key(value: object) -> str:
            if not isinstance(value, str):
                raise EngineError("the elements have no canonical order")
            return value

        return text_key
    if kind == "money":
        spelling = money_of(reference)

        def money_key(value: object) -> int:
            money = money_of(value)
            same_money_spelling(spelling, money)
            return int(money["minor"])

        return money_key
    raise EngineError(f"unknown canonical order {kind}")


def ordered_values(operand: object) -> object:
    """`sort`: a stable copy in the canonical order (`EXPR-10.2.14`)."""
    values = list_missing_readings(operand, "sort")
    if isinstance(values, Undetermined):
        return values
    domains = list_domains(values)
    domain = list_element_domain(values)
    if not values:
        return ValueList([], [], domain)
    key = order_key(canonical_kind(domain, list(values)), values[0])
    order = sorted(range(len(values)), key=lambda index: key(values[index]))
    return ValueList(
        [values[index] for index in order],
        [domains[index] for index in order],
        domain,
    )


def list_values_without_sentinels(operand: object, op: str) -> list | Undetermined:
    values = list_values(operand, op)
    if isinstance(values, Undetermined):
        return values
    sentinel = element_sentinel(list(values))
    return sentinel if sentinel is not None else values


def list_missing_readings(operand: object, op: str) -> list | Undetermined:
    """The elements of an aggregate that reads a `null` as a missing reading (`EXPR-10.2.3`)."""
    values = list_values(operand, op)
    if isinstance(values, Undetermined):
        return values
    elements = ValueList(
        [UNKNOWN if item is None or item is ABSENT else item for item in values],
        list_domains(values),
        list_element_domain(values),
    )
    sentinel = element_sentinel(list(elements))
    return sentinel if sentinel is not None else elements


def distinct_values(operand: object) -> object:
    """`distinct`: the first occurrence of each value, in input order (`EXPR-10.2.16`)."""
    values = list_missing_readings(operand, "distinct")
    if isinstance(values, Undetermined):
        return values
    domains = list_domains(values)
    seen: set[str] = set()
    kept_values: list = []
    kept_domains: list = []
    for index, element in enumerate(values):
        domain = domains[index] if index < len(domains) else None
        token = key_token(element, domain)
        if token in seen:
            continue
        seen.add(token)
        kept_values.append(element)
        kept_domains.append(domain)
    return ValueList(kept_values, kept_domains, list_element_domain(values))


def sliced_values(operand: object, start: int, count: int) -> object:
    """`slice`: a clamped window over the elements (`EXPR-10.2.15`)."""
    if start < 0 or count < 0:
        raise EngineError("slice refuses a negative start or count")
    values = list_values(operand, "slice")
    if isinstance(values, Undetermined):
        return values
    domains = list_domains(values)
    chosen = range(start, min(start + count, len(values))) if start < len(values) else range(0)
    return ValueList(
        [values[index] for index in chosen],
        [domains[index] for index in chosen],
        list_element_domain(values),
    )


def reversed_values(operand: object) -> object:
    """`reverse`: a copy in the opposite order (`EXPR-10.2.17`)."""
    values = list_values_without_sentinels(operand, "reverse")
    if isinstance(values, Undetermined):
        return values
    return ValueList(
        list(reversed(values)),
        list(reversed(list_domains(values))),
        list_element_domain(values),
    )


def first_value(operand: object) -> object:
    """`first`: the first element, `null` for an empty list (`EXPR-10.2.9`)."""
    values = list_values(operand, "first")
    if isinstance(values, Undetermined):
        return values
    sentinel = element_sentinel(list(values))
    if sentinel is not None:
        return sentinel
    return values[0] if values else None


def last_value(operand: object) -> object:
    """`last`: the last element, `null` for an empty list (`EXPR-10.2.10`)."""
    values = list_values(operand, "last")
    if isinstance(values, Undetermined):
        return values
    sentinel = element_sentinel(list(values))
    if sentinel is not None:
        return sentinel
    return values[-1] if values else None


def median_value(operand: object) -> object:
    """`median`: the middle element or the exact midpoint (`EXPR-10.2.8`)."""
    values = mean_elements(operand, "median")
    if isinstance(values, Undetermined):
        return values
    if not values:
        return UNKNOWN
    ordered = sorted((numeric(value) for value in values))
    middle = len(ordered) // 2
    if len(ordered) % 2 == 1:
        return decimal_text(ordered[middle])
    midpoint = (Fraction(ordered[middle - 1]) + Fraction(ordered[middle])) / 2
    text = fraction_decimal_text(midpoint)
    if text is None:  # pragma: no cover - halving a finite decimal always terminates
        raise EngineError("median midpoint has no exact decimal spelling")
    return text


def mode_value(operand: object) -> object:
    """`mode`: the most frequent value, ties to the smallest (`EXPR-10.2.13`)."""
    values = list_missing_readings(operand, "mode")
    if isinstance(values, Undetermined):
        return values
    if not values:
        return None
    domains = list_domains(values)
    counts: dict[str, int] = {}
    candidates: dict[str, object] = {}
    for index, element in enumerate(values):
        domain = domains[index] if index < len(domains) else None
        token = key_token(element, domain)
        counts[token] = counts.get(token, 0) + 1
        candidates.setdefault(token, element)
    kind = canonical_kind(list_element_domain(values), list(values))
    if kind == "money":
        # `mode` accepts the domains that have a canonical order; money's needs a currency
        # the element does not carry, so the call is refused (`EXPR-10.2.13`).
        raise EngineError("mode requires a domain with a canonical order")
    best = max(counts.values())
    tied = [candidates[token] for token, count in counts.items() if count == best]
    return min(tied, key=order_key(kind, tied[0]))


def ascii_case(text: str, upper: bool) -> str:
    if upper:
        return "".join(chr(ord(c) - 32) if "a" <= c <= "z" else c for c in text)
    return "".join(chr(ord(c) + 32) if "A" <= c <= "Z" else c for c in text)


def literal_replace(text: str, find: str, with_text: str) -> str:
    """`EXPR-14.1.7`: every non-overlapping occurrence, scanning left to right."""
    if find == "":
        raise EngineError("replace refuses an empty find")
    return text.replace(find, with_text)


def literal_split(text: str, separator: str) -> list[str]:
    """`EXPR-14.1.8`: the text between literal occurrences; an empty subject is one segment."""
    if separator == "":
        raise EngineError("split refuses an empty separator")
    return ValueList(text.split(separator), ["string"] * (text.count(separator) + 1), "string")


def code_point_window(text: str, start: int, length: int) -> str:
    """`EXPR-14.1.9`: `length` code points from `start`, clamped rather than padded."""
    if start < 0 or length < 0:
        raise EngineError("substring refuses a negative start or length")
    return text[start : start + length]


def literal_index(text: str, find: str) -> int:
    """`EXPR-14.1.10`: the code-point index of the first occurrence, or `-1`."""
    return text.find(find)


def joined_text(values: object, separator: str) -> str:
    """`EXPR-14.1.11`: text entries joined by the separator; an empty list is empty text."""
    if not isinstance(values, list):
        raise EngineError("join requires a list")
    parts = []
    for value in values:
        if not isinstance(value, str):
            raise EngineError("join requires text elements")
        parts.append(value)
    return separator.join(parts)


def joined_operands(op: str, args: list) -> str:
    """`EXPR-14.1.15`: `concat` over two to 32 text operands, folded left to right."""
    if not 2 <= len(args) <= 32:
        raise EngineError(f"{op} takes 2 to 32 operands")
    parts = []
    for value in args:
        if not isinstance(value, str):
            raise EngineError(f"{op} requires text operands")
        parts.append(value)
    return "".join(parts)


def apply_builtin(
    op: str, args: list, domains: list | None = None, error_path: str | None = None
) -> object:
    """One built-in over already-evaluated arguments (`EXPR-7.2`, `EXPR-9`..`EXPR-14`).

    `domains` is the static domain each argument states (`EXPR-5.1.11`); only `pow` needs it,
    because its result domain depends on the pair's domains as well as their values. An
    aggregate's `error_path` names the source whose fold refused, as the runtime diagnostic does.
    """
    stated = domains or [None] * len(args)
    if op == "sum":
        if len(args) != 1:
            raise EngineError("sum takes one argument")
        try:
            return sum_values(op, args[0])
        except EngineError as error:
            if error_path is not None and error.path is None:
                raise EngineError(error.detail, error_path) from error
            raise
    if op in ("parse_date", "parse_instant"):
        # A miss is the empty value `null`, and so is a `null` operand: the empty value stays
        # the empty value while an undetermined operand propagates (`EXPR-13.1.13`,
        # `EXPR-13.1.14`).
        if len(args) != 1:
            raise EngineError(f"{op} takes one argument")
        operand = args[0]
        if isinstance(operand, Undetermined):
            return operand
        if operand is None:
            return None
        text = string_argument(operand, op)
        return text if (is_plain_date(text) if op == "parse_date" else is_instant(text)) else None

    undetermined = propagated(args)
    if isinstance(undetermined, Undetermined):
        return undetermined

    if op == "len":
        operand = args[0]
        if isinstance(operand, str):
            return len(operand)
        if isinstance(operand, list):
            return len(operand)
        raise EngineError("len requires a text or list operand")
    if op in ("lower", "upper"):
        return ascii_case(string_argument(args[0], op), op == "upper")
    if op == "trim":
        return string_argument(args[0], op).strip(ASCII_WHITESPACE)
    if op == "is_email":
        return is_email_address(string_argument(args[0], op))
    if op == "is_phone":
        return is_e164_phone_number(string_argument(args[0], op))
    if op == "is_url":
        return is_http_url(string_argument(args[0], op))
    if op == "to_decimal":
        return decimal_text_argument(args[0], op)
    if op == "to_string":
        operand = args[0]
        if isinstance(operand, dict):
            money = money_of(operand)
            sign = "-" if money["minor"].startswith("-") else ""
            digits = money["minor"][1:] if sign else money["minor"]
            scale = money["scale"]
            if scale == 0:
                return sign + digits
            padded = digits.rjust(scale + 1, "0")
            return sign + padded[:-scale] + "." + padded[-scale:]
        if isinstance(operand, str):
            return operand
        if isinstance(operand, bool):
            return "true" if operand else "false"
        if isinstance(operand, int) and abs(operand) <= MAX_SAFE_INTEGER:
            return str(operand)
        raise EngineError("to_string requires a scalar operand")
    if op == "parse_integer":
        text = string_argument(args[0], op)
        if not INTEGER_TEXT.match(text) or text == "-0":
            return None
        parsed = int(text)
        return parsed if abs(parsed) <= MAX_SAFE_INTEGER else None
    if op == "parse_decimal":
        text = string_argument(args[0], op)
        if not DECIMAL_TEXT.match(text) or text == "-0":
            return None
        return text if significant_digits(text) <= DECIMAL_PRECISION else None
    if op in ("starts_with", "ends_with"):
        text = string_argument(args[0], op)
        part = string_argument(args[1], op)
        return text.startswith(part) if op == "starts_with" else text.endswith(part)
    if op == "replace":
        return literal_replace(
            string_argument(args[0], op),
            string_argument(args[1], op),
            string_argument(args[2], op),
        )
    if op == "split":
        return literal_split(string_argument(args[0], op), string_argument(args[1], op))
    if op == "substring":
        return code_point_window(
            string_argument(args[0], op),
            integer_argument(args[1], op),
            integer_argument(args[2], op),
        )
    if op == "index_of":
        return literal_index(string_argument(args[0], op), string_argument(args[1], op))
    if op == "join":
        return joined_text(args[0], string_argument(args[1], op))
    if op == "concat":
        return joined_operands(op, args)
    if op == "ascii_match":
        return ascii_match(string_argument(args[0], op), string_argument(args[1], op))
    if op in NAMED_ROUNDINGS:
        if len(args) != 2:
            raise EngineError(f"{op} takes exactly two arguments")
        return round_decimal(
            op,
            decimal_text_argument(args[0], op),
            scale_argument(args[1]),
        )
    if op == "pow":
        if len(args) != 2:
            raise EngineError("pow takes exactly two arguments")
        return numeric_power(args[0], args[1], stated[0], stated[1])
    if op == "money_minor":
        return money_of(args[0])["minor"]
    if op == "money_currency":
        return money_of(args[0])["currency"]
    if op == "money_scale":
        return money_of(args[0])["scale"]
    if op == "money_from_minor":
        return money_from_minor(args[0], args[1], args[2], args[3])
    if op == "add_days":
        return add_days(string_argument(args[0], op), integer_argument(args[1], op))
    if op == "add_months":
        return add_months(string_argument(args[0], op), integer_argument(args[1], op))
    if op == "add_years":
        return add_years(string_argument(args[0], op), integer_argument(args[1], op))
    if op == "days_between":
        return days_between(string_argument(args[0], op), string_argument(args[1], op))
    if op == "months_between":
        return months_between(string_argument(args[0], op), string_argument(args[1], op))
    if op == "add_minutes":
        # A `time` wraps inside the day and an `instant` continues into the next one; the
        # spelling, not a declaration, tells them apart because the function is total over
        # both domains (`MODEL-2.1.23`).
        first = string_argument(args[0], op)
        amount = integer_argument(args[1], op)
        if TIME_TEXT.match(first):
            return add_minutes_to_time(first, amount)
        return add_minutes(first, amount)
    if op == "minutes_between":
        first = string_argument(args[0], op)
        second = string_argument(args[1], op)
        if TIME_TEXT.match(first):
            return minutes_between_times(first, second)
        return minutes_between(first, second)
    if op == "start_of_day":
        return start_of_day(args[0])
    if op == "civil_date":
        return civil_date(args[0])
    if op in ("year", "month", "day", "weekday"):
        return date_component(args[0], op)
    if op in ("duration_minutes", "duration_seconds"):
        return duration_seconds(args[0], op)
    if op == "abs":
        operand = args[0]
        if isinstance(operand, dict):
            money = money_of(operand)
            return {**money, "minor": money["minor"].lstrip("-")}
        if isinstance(operand, bool):
            raise EngineError("abs requires an integer, decimal or money operand")
        if isinstance(operand, int):
            return safe_integer(abs(operand))
        text = decimal_text_argument(operand, op)
        value = Decimal(text)
        return "0" if value == 0 else decimal_text(abs(value))
    if op in ("ceil", "floor"):
        operand = args[0]
        if not isinstance(operand, str):
            raise EngineError(f"{op} requires a decimal operand")
        decimal_of(operand)
        rounding = ROUND_CEILING if op == "ceil" else ROUND_FLOOR
        return safe_integer(int(quantized(Decimal(operand), Decimal(1), rounding)))
    if op == "avg":
        return mean_value(args[0])
    if op == "median":
        return median_value(args[0])
    if op == "first":
        return first_value(args[0])
    if op == "last":
        return last_value(args[0])
    if op == "mode":
        return mode_value(args[0])
    if op == "sort":
        return ordered_values(args[0])
    if op == "distinct":
        return distinct_values(args[0])
    if op == "reverse":
        return reversed_values(args[0])
    if op == "slice":
        return sliced_values(
            args[0], integer_argument(args[1], op), integer_argument(args[2], op)
        )
    raise NotImplemented(f"built-in {op} is not implemented by the oracle")


def exponent_value(exponent: object) -> Decimal:
    """`pow`'s exponent as an exact decimal (`EXPR-11.1.8`): any numeric value."""
    if isinstance(exponent, bool):
        raise EngineError("pow requires a numeric exponent")
    if isinstance(exponent, int):
        return Decimal(exponent)
    if isinstance(exponent, str):
        return Decimal(decimal_text_argument(exponent, "pow"))
    raise EngineError("pow requires a numeric exponent")


def integer_exponent(exponent: object, domain: str | None) -> int | None:
    """The exponent as a whole number when its domain and value are integer, else `None`."""
    stated = domain == "integer" or (domain is None and isinstance(exponent, int))
    if not stated:
        return None
    value = exponent_value(exponent)
    return int(value) if value == value.to_integral_value() else None


def decimal_power(base: str, exponent: str) -> str:
    """A power that is not the integer pair: 34 significant digits, one `half_even` rounding.

    `EXPR-11.1.8`: a decimal base, a fractional exponent and a negative exponent all answer
    canonical decimal text rounded once at the language's precision; a power with no finite
    decimal result — a negative base with a fractional exponent, or a divisor of zero — is
    `ENGINE_ERROR`, and so is a magnitude outside the exponent budget (`EXPR-11.1.2`).
    """
    try:
        with localcontext() as context:
            context.prec = DECIMAL_PRECISION
            context.rounding = ROUND_HALF_EVEN
            result = Decimal(base) ** Decimal(exponent)
    except (ArithmeticError, ValueError) as error:
        raise EngineError("pow has no finite decimal result") from error
    if not result.is_finite():
        raise EngineError("pow has no finite decimal result")
    return decimal_text(require_exponent_budget(result))


def numeric_power(
    base: object,
    exponent: object,
    base_domain: str | None = None,
    exponent_domain: str | None = None,
) -> object:
    """`pow(a, b)` (`EXPR-11.1.8`).

    An `integer` base with a non-negative `integer` exponent answers an `integer` by repeated
    squaring and refuses a result outside the canonical range (`EXPR-5.1.2`). Every other pair
    answers canonical decimal text rounded once to 34 significant digits (`EXPR-11.1.8`,
    `EXPR-11.1.5`); `pow(x, 0)` is `1` in the base's domain, and a measured base is refused.
    """
    if isinstance(base, dict):
        raise EngineError("pow cannot name the unit of a money, quantity or duration base")
    if isinstance(base, bool):
        raise EngineError("pow requires an integer or decimal base")
    stated = integer_exponent(exponent, exponent_domain)
    if isinstance(base, int) and stated is not None and stated >= 0:
        return safe_integer(integer_power(base, stated))
    base_text = decimal_text_argument(base, "pow")
    return decimal_power(base_text, decimal_text_argument(exponent, "pow"))


def arithmetic_chain_domain(op: str, left: str | None, right: str | None) -> str | None:
    """The domain after one `+` or `*` step of a variadic arithmetic chain."""
    if left in MEASURED_DOMAINS:
        return left
    if right in MEASURED_DOMAINS:
        return right
    if op == "+" and left == "string" and right == "string":
        return "string"
    if left == "integer" and right == "integer":
        return "integer"
    return None if left is None or right is None else "decimal"


def arithmetic_value(op: str, args: list, domains: list) -> object:
    """`+`, `-`, `*`, `/`, `%` and `//` on decided operands (`EXPR-6.1.4`).

    The result keeps the domain the artifact declares: two integer operands produce an
    integer, which is what a computed target of `integer` receives. `%` and `//` are the
    integer floor pair (`EXPR-11.1.7`); `/` is the decimal quotient (`EXPR-11.1.5`); a
    measured value keeps its unit through `+`, `-`, `*` and `/` (`EXPR-11.1.14`); any further
    result is exact decimal text at the language's precision.
    """
    if len(args) == 1:
        if op != "-":
            raise EngineError(f"{op} takes two operands")
        # No measured domain has a negation form: the compiler refuses one.
        if measured_kind(args[0]) is not None:
            raise EngineError("unary `-` is not defined on a measured value")
        if all(domain == "integer" for domain in domains):
            return safe_integer(-integer_argument(args[0], op))
        text = Decimal(decimal_text_argument(args[0], op))
        return "0" if text == 0 else decimal_text(-text)
    if len(args) > 2 and op in ("+", "*"):
        # The grammar folds a run of `+` or `*` into one node. Preserve each intermediate
        # domain: an integer pair can overflow before a later decimal operand widens it.
        result = args[0]
        result_domain = domains[0]
        for operand, domain in zip(args[1:], domains[1:]):
            result = arithmetic_value(op, [result, operand], [result_domain, domain])
            result_domain = arithmetic_chain_domain(op, result_domain, domain)
        return result
    if len(args) != 2:
        raise EngineError(f"{op} takes two operands")
    left, right = args
    if op in ("%", "//"):
        if not all(domain == "integer" for domain in domains):
            raise EngineError(f"{op} requires integer operands")
        dividend = integer_argument(left, op)
        divisor = integer_argument(right, op)
        if divisor == 0:
            raise EngineError(f"{op} divisor is zero")
        # Python's `//` and `%` are the floor pair of `EXPR-11.1.7`: the quotient rounds toward
        # negative infinity and the remainder carries the divisor's sign.
        return dividend // divisor if op == "//" else dividend % divisor
    left_kind, right_kind = measured_kind(left), measured_kind(right)
    if op == "/":
        if left_kind is not None and right_kind is not None:
            if left_kind != right_kind:
                raise EngineError(unit_refusal(op, left_kind, right_kind))
            return measured_ratio(left, right, left_kind)
        if left_kind is not None:
            return measured_scaled(left, right, op)
        if right_kind is not None:
            raise EngineError(unit_refusal(op, "number", right_kind))
        return divide_decimal(
            stored_decimal_text_argument(left, op), stored_decimal_text_argument(right, op)
        )
    if op == "*":
        if left_kind is not None and right_kind is not None:
            raise EngineError(unit_refusal(op, left_kind, right_kind))
        if left_kind is not None:
            return measured_scaled(left, right, op)
        if right_kind is not None:
            return measured_scaled(right, left, op)
    elif left_kind is not None or right_kind is not None:
        # One domain and one spelling: a mismatch the values state is `ENGINE_ERROR`.
        return measured_add(op, left, right)
    if op == "+" and isinstance(left, str) and isinstance(right, str):
        # Text operands concatenate; a decimal pair is arithmetic under the same operator.
        if not (is_decimal_text(left) and is_decimal_text(right)):
            return left + right
    if all(domain == "integer" for domain in domains):
        first = integer_argument(left, op)
        second = integer_argument(right, op)
        result = first + second if op == "+" else first - second if op == "-" else first * second
        return safe_integer(result)
    first = stored_decimal_text_argument(left, op)
    second = stored_decimal_text_argument(right, op)
    with localcontext() as context:
        context.prec = (
            addition_precision(first, second)
            if op in ("+", "-")
            else arithmetic_precision(first, second)
        )
        a, b = Decimal(first), Decimal(second)
        result = a + b if op == "+" else a - b if op == "-" else a * b
    return decimal_text(result)


def safe_integer(value: int) -> int:
    """An integer result outside the canonical range is `ENGINE_ERROR` (`EXPR-11.1.10`)."""
    if abs(value) > MAX_SAFE_INTEGER:
        raise EngineError("integer result is outside the canonical range")
    return value


def read_paths(node: dict, into: set[str], binders: frozenset[str] = frozenset()) -> None:
    kind = node.get("kind")
    if kind == "path":
        segments = node["path"].split(".")
        if segments[0] in binders:
            # A binder names the element a comprehension is visiting, not a record field, so
            # the path it anchors is a member of that element (`EXPR-10.1.2`).
            if len(segments) > 1:
                into.add(".".join(segments[1:]))
        else:
            into.add(node["path"])
    elif kind == "list":
        for item in node["items"]:
            read_paths(item, into, binders)
    elif kind == "comprehension":
        name = (node.get("binder") or {}).get("name")
        inner = binders | ({name} if isinstance(name, str) else set())
        read_paths(node["source"], into, binders)
        if "valueExpr" in node:
            read_paths(node["valueExpr"], into, inner)
        if "predicate" in node:
            read_paths(node["predicate"], into, inner)
    elif kind != "literal":
        for arg in node["args"]:
            read_paths(arg, into, binders)


def read_field_refs(nodes: list[dict]) -> list[dict]:
    """Every field an expression read: a nested read names each segment of its path."""
    paths: set[str] = set()
    for node in nodes:
        read_paths(node, paths)
    fields: set[str] = set()
    for path in paths:
        if path.startswith(("context.", "$")):
            continue
        fields.update(segment for segment in path.split(".") if segment)
    return [{"fieldId": field} for field in sorted(fields)]


def rule_expressions(rule: dict) -> list[dict]:
    """Every expression slot a rule carries, so a read in any of them is a read."""
    nodes = [rule["expr"]]
    if "referWhen" in rule:
        nodes.append(rule["referWhen"])
    nodes.extend(rule.get("params", {}).values())
    if rule["kind"] == "screen":
        for reason in rule.get("reasons", []):
            nodes.append(reason["when"])
            nodes.extend(reason.get("params", {}).values())
    gate = rule.get("gate")
    if gate is not None:
        if "activeWhen" in gate:
            nodes.append(gate["activeWhen"])
        for item in gate.get("items", []):
            nodes.append(item["expr"])
            nodes.extend(item.get("params", {}).values())
    return nodes


def _collect_layout_fields(nodes: list, into: set[str]) -> None:
    for node in nodes:
        if node.get("kind") == "field":
            into.add(node["fieldId"])
        elif node.get("kind") in ("section", "group", "step", "wizard"):
            _collect_layout_fields(node.get("children", []), into)


def layout_targets(schema: dict) -> dict[str, set[str]]:
    """Every step and section a fold may name, with the fields its subtree places.

    The model states a section's id optionally and gives a group none, so a section without an
    id is not a target, while its fields still belong to the enclosing target's fold.
    """
    targets: dict[str, set[str]] = {}

    def visit(nodes: list) -> None:
        for node in nodes:
            if node.get("kind") == "step" and isinstance(node.get("stepId"), str):
                fields: set[str] = set()
                _collect_layout_fields(node.get("children", []), fields)
                targets[node["stepId"]] = fields
            if node.get("kind") == "section" and isinstance(node.get("sectionId"), str):
                fields = set()
                _collect_layout_fields(node.get("children", []), fields)
                targets[node["sectionId"]] = fields
            if node.get("kind") in ("section", "group", "step", "wizard"):
                visit(node.get("children", []))

    visit(schema.get("layout", []))
    return targets


def rules_in_layout_target(schema: dict, target_id: str, asking: dict | None) -> list[dict]:
    """The rules whose declared fields a layout target places, excluding the asking rule."""
    targets = layout_targets(schema)
    if target_id not in targets:
        raise EngineError(f"rule_ok_in names layout target {target_id!r}, which this artifact does not declare")
    fields = targets[target_id]
    selected = []
    for rule in schema.get("rules", []):
        if rule is asking:
            continue
        ids = rule.get("fieldIds")
        if ids is None:
            ids = [rule["fieldId"]] if "fieldId" in rule else []
        if any(field in fields for field in ids):
            selected.append(rule)
    return selected


def item_expressions(item: dict) -> list[dict]:
    """A gate item's expression and every message argument it binds."""
    return [item["expr"], *item.get("params", {}).values()]


def folded_rule_of(item: dict) -> str | None:
    """The rule an item folds, exactly when its expression is `rule_ok(<ruleId>)`.

    An item that composes its own condition folds no single rule and states none
    (`RULES-2.1.2`).
    """
    expr = item["expr"]
    if expr.get("kind") != "call" or expr.get("op") != "rule_ok":
        return None
    args = expr.get("args", [])
    if len(args) != 1:
        return None
    target = args[0]
    value = target.get("value")
    return value if target.get("kind") == "literal" and isinstance(value, str) else None


def gate_item_result(
    item: dict,
    status: str,
    params: dict | None,
    fields: list[dict],
    params_withheld: bool = False,
) -> dict:
    """One gate item's result, shaped the same for an evaluated and a deferred gate."""
    result = {"itemId": item["itemId"]}
    folded = folded_rule_of(item)
    if folded is not None:
        result["ruleId"] = folded
    result["status"] = status
    result["messageKey"] = item["messageKey"]
    if params is not None:
        result["params"] = params
    elif params_withheld:
        result["paramsWithheld"] = True
    if fields:
        result["fields"] = fields
    return result


class Report:
    """One evaluation, built to the report clauses rather than from engine output."""

    def __init__(self, schema: dict, vector: dict) -> None:
        self.schema = schema
        self.vector = vector
        self.fields: dict[str, dict] = {}
        self.declaration_paths: dict[str, str] = {}
        self.context_roots: dict[str, dict] = {}
        self.env = vector.get("env", {})
        self.values = vector["input"].get("values", {})
        self.context = dict(vector["input"].get("context", {}))
        # The host supplies the record date and the engine states its own artifact version
        # (`EXPR-5.1.9`): neither is ever read from a clock.
        if "recordDate" in self.env:
            self.context.setdefault("record_date", self.env["recordDate"])
        self.context.setdefault("schema_version", schema["schemaVersion"])
        self.access = {entry["fieldId"]: entry["access"] for entry in vector["input"].get("access", [])}
        # `redacted` is per `(fieldId, rowKey?)` (CTX-3.1.3), and a container read carries
        # every row, so a row-scoped redaction withholds the container it sits in too.
        self.redacted_fields = {ref["fieldId"] for ref in vector["input"].get("redacted", [])}
        self.session_writes = {self.field_key(ref) for ref in vector["input"].get("sessionWrites", [])}
        self.considered: dict[str, dict] = {}
        # A computed value shadows the submitted one for every later read of that field, and
        # a computed value that is undetermined propagates like any other (`RULES-2.1.7`).
        self.computed: dict[str, object] = {}
        self.rule_statuses: dict[str, str] = {}
        # A refusal is reported once per field, so the diagnostic stream cannot say whether
        # *this* rule read something it may not: a later reader takes a cached answer and
        # records nothing new. Every observation is logged instead, attributed to the rule that
        # made it (`[ACCESS-5.1.1]`), so a gate's policy and a screen's reasons no longer depend
        # on which rule happened to run first.
        self.denials: list[tuple[str | None, str]] = []
        self.diagnostics: list[dict] = []
        self.diagnostic_owners: list[str | None] = []
        self.current_rule_id: str | None = None
        # The comprehension binder scopes in force, innermost last (`EXPR-10.1.2`).
        self.bindings: list[dict[str, object]] = []
        self.gates: dict[str, dict] = {}
        self.screens: dict[str, dict] = {}
        self.denied: set[str] = set()
        self.quote_withheld_reads: int = 0
        self.deferred_reads: int = 0
        self.resolving_writers: bool = False
        self.visibility_in_progress: set[str] = set()
        self.rules_in_progress: set[str] = set()
        self.index_fields(schema["fields"])
        self.declared_field_paths = set(self.declaration_paths.values())
        self.visible_rules_by_field: dict[str, list[dict]] = self.build_visibility_index()
        document_on_hide = schema.get("onHide", "preserve")
        self.withholdable_fields: set[str] = {
            field_id
            for field_id, field in self.fields.items()
            if (field.get("onHide") or document_on_hide) == "exclude"
            and field_id in self.visible_rules_by_field
        }
        # The reserved roots are readable without a declaration (`CTX-1.2.1`); an author may
        # declare any other root, and only a declared one is readable.
        self.context_roots = {
            "record_date": {"primitive": "date", "nullability": "required"},
            "schema_version": {"primitive": "integer", "nullability": "required"},
        }
        for root in schema.get("context", {}).get("roots", []):
            self.context_roots[root["path"]] = {
                "primitive": root["primitive"],
                "nullability": root.get("nullability", "required"),
            }

    def denial_mark(self) -> int:
        """A position in the read stream, so a caller can ask about its own reads."""
        return len(self.denials)

    def note_denials(self, fields: list[str]) -> None:
        for field_id in fields:
            self.denials.append((self.current_rule_id, field_id))

    def denied_since(self, mark: int, rule_id: str) -> list[str]:
        """The fields refused to `rule_id`'s own reads since `mark`, in read order."""
        seen: list[str] = []
        for owner, field_id in self.denials[mark:]:
            if owner != rule_id or field_id in seen:
                continue
            seen.append(field_id)
        return seen

    @staticmethod
    def field_key(ref: dict) -> str:
        return ref["fieldId"] if "rowKey" not in ref else f"{ref['fieldId']}@{ref['rowKey']}"

    def index_fields(self, fields: list[dict], prefix: str = "") -> None:
        for field in fields:
            field_id = field["fieldId"]
            path = f"{prefix}.{field_id}" if prefix else field_id
            self.fields[field_id] = field
            self.declaration_paths[field_id] = path
            self.index_fields(field.get("fields", []), path)

    def build_visibility_index(self) -> dict[str, list[dict]]:
        """Every `visible` rule that can hide each declared field, including descendants."""
        by_field: dict[str, list[dict]] = {}

        def add_descendants(field: dict, rule: dict) -> None:
            for member in field.get("fields", []):
                by_field.setdefault(member["fieldId"], []).append(rule)
                add_descendants(member, rule)

        for rule in self.schema.get("rules", []):
            if rule["kind"] != "visible":
                continue
            if rule.get("scope") == "item" and "targetFieldId" in rule:
                targets = [rule["targetFieldId"]]
            elif "fieldIds" in rule:
                targets = list(rule["fieldIds"])
            elif "fieldId" in rule:
                targets = [rule["fieldId"]]
            else:
                targets = []
            for target in targets:
                by_field.setdefault(target, []).append(rule)
                declaration = self.fields.get(target)
                if declaration is not None:
                    add_descendants(declaration, rule)
        return by_field

    def declared_path(self, path: str) -> tuple[dict | None, list[str]]:
        """The declaration a path lands on, and the declared fields the walk crosses.

        A path is not a list of field identifiers: it crosses declared fields and, on the way,
        the intrinsic members of a closed-record primitive (`f_fee.currency` reads the money
        value's member, not a record field of that name). Only the declared fields it crosses
        are considered for access, so a member a value carries cannot decide an unrelated
        verdict (`[ACCESS-1.3.2]`, `[CANON-3.1.2]`).
        """
        segments = [segment for segment in path.split(".") if segment]
        if not segments:
            return None, []
        current = self.fields.get(segments[0])
        if current is None:
            return None, []
        declared = [segments[0]]
        for index, segment in enumerate(segments[1:], start=1):
            child = next(
                (member for member in current.get("fields", []) if member["fieldId"] == segment),
                None,
            )
            if child is not None:
                current = child
                # An intrinsic geo record has member declarations for type resolution, but
                # those members are not record fields an access overlay can name.
                candidate = ".".join(segments[: index + 1])
                if candidate in self.declared_field_paths:
                    declared.append(segment)
                continue
            current = intrinsic_member(current, segment)
            if current is None:
                return None, []
        return current, declared

    def field_for(self, path: str) -> dict | None:
        return self.declared_path(path)[0]

    def written_deliverable(self, field_id: str) -> bool:
        """Whether a writer's value may be stated where its target is delivered."""
        path = self.declaration_paths.get(field_id)
        if path is None:
            return False
        return all(
            declaration not in self.redacted_fields and self.is_readable(declaration)
            for declaration in path.split(".")
        )

    def writer_value_extra(self, rule: dict, value: object) -> dict:
        """The value a decided writer produced, withheld exactly where delivery withholds it."""
        if "fieldId" not in rule or self.written_deliverable(rule["fieldId"]):
            return {"value": value}
        return {}

    def diagnostic(self, code: str, severity: str | None = None, **context: object) -> None:
        """One diagnostic, at the code's declared severity unless the caller names another.

        The one cause a rule owns rather than the engine's is a gate's own undecidedness: its
        `UNDETERMINED` diagnostic carries the gate's effective severity (`RULES-1.1.5`,
        `RULES-2.1.2`), so a `warn` or `info` gate reports the cause without folding it.
        """
        declared, message_key = DIAGNOSTICS[code]
        self.diagnostics.append(
            {"code": code, "severity": severity or declared, "messageKey": message_key, **context}
        )
        self.diagnostic_owners.append(self.current_rule_id)

    def running_rule_kind(self) -> str:
        """The kind of the rule whose evaluation raised, as the diagnostic's `operation`."""
        rule = next(
            (
                entry
                for entry in self.schema.get("rules", [])
                if entry["ruleId"] == self.current_rule_id
            ),
            None,
        )
        return rule["kind"] if rule is not None else "expression"

    def engine_error_diagnostic(
        self, error: EngineError, operation: str, **context: object
    ) -> None:
        """State one engine refusal with its cause and the operation that raised it.

        `EXPR-18.1.3` requires raw canonical parameters and `CANON-3.1.5` forbids the value
        that was refused: `detail` is the value-free cause the operation itself states and
        `operation` names the rule kind that was running.
        """
        self.diagnostic(
            "ENGINE_ERROR",
            params={
                "detail": error.detail,
                "operation": operation,
                **({} if error.path is None else {"path": error.path}),
            },
            **context,
        )

    def is_readable(self, field_id: str) -> bool:
        access = self.access.get(field_id, "read_only")
        if access == "write_only":
            return self.field_key({"fieldId": field_id}) in self.session_writes
        return access in ("read_write", "read_only")

    def is_field_visible(self, field_id: str) -> bool:
        """Whether the `visible` rules reaching `field_id` leave it visible (`RULES-2.1.4`)."""
        if self.resolving_writers or field_id in self.visibility_in_progress:
            return True
        rules = self.visible_rules_by_field.get(field_id, [])
        if not rules:
            return True
        if any(rule["ruleId"] in self.rules_in_progress for rule in rules):
            return True
        self.visibility_in_progress.add(field_id)
        saved_taint = self.quote_withheld_reads
        saved_deferred = self.deferred_reads
        try:
            for rule in rules:
                try:
                    if self.rule_status_of(rule["ruleId"]) == "FAIL":
                        return False
                except EngineError:
                    continue
            return True
        finally:
            self.quote_withheld_reads = saved_taint
            self.deferred_reads = saved_deferred
            self.visibility_in_progress.discard(field_id)

    def is_quote_withheld(self, field_id: str) -> bool:
        """Whether a payload may not quote `field_id`, including a session-written `write_only`
        or a field hidden by a `visible` rule under `onHide: "exclude"` (`[RULES-1.1.8]`)."""
        if self.access.get(field_id, "read_only") in ("write_only", "masked", "hidden"):
            return True
        if field_id not in self.withholdable_fields:
            return False
        return not self.is_field_visible(field_id)

    def has_quote_withheld_member(self, field: dict) -> bool:
        for member in field.get("fields", []):
            if self.is_quote_withheld(member["fieldId"]):
                return True
            if self.has_quote_withheld_member(member):
                return True
        return False

    def unreadable_member(self, field: dict) -> str | None:
        """The first member of a container read this device may not read, if any."""
        for member in field.get("fields", []):
            if not self.is_readable(member["fieldId"]):
                if member["fieldId"] not in self.denied:
                    self.denied.add(member["fieldId"])
                    self.diagnostic("ACCESS_DENIED", fieldId=member["fieldId"])
                return member["fieldId"]
            nested = self.unreadable_member(member)
            if nested is not None:
                return nested
        return None

    def has_redacted_member(self, field: dict) -> bool:
        for member in field.get("fields", []):
            if member["fieldId"] in self.redacted_fields:
                return True
            if self.has_redacted_member(member):
                return True
        return False

    def read_path(self, path: str) -> object:
        segments = path.split(".")
        bound = self.bound_value(segments[0])
        if bound is not _NOT_BOUND:
            return bound_member(bound, segments[1:])
        if segments[0] == "$":
            raise NotImplemented("an implicit binder no comprehension binds")
        if segments[0] == "context":
            root = ".".join(segments[1:])
            declared = self.context_roots.get(root)
            if declared is None:
                raise EngineError(f"undeclared context root: {path}")
            if root not in self.context:
                return UNKNOWN if declared["nullability"] == "required" else ABSENT
            return self.context[root]
        field, read_fields = self.declared_path(path)
        if field is None:
            raise EngineError(f"undeclared field: {path}")
        field_id = segments[0]
        # A nested read traverses every declared container on the way to the member it lands
        # on; all of them are considered fields and any of their states can refuse the read
        # (`[ACCESS-1.3.2]`, `[ACCESS-1.3.3]`, `[ACCESS-5.1.1]`), and redaction is resolved
        # per field (`[CTX-3.1.3]`).
        for read_id in read_fields:
            self.considered[read_id] = {"fieldId": read_id}
        denied = False
        refused: list[str] = []
        for read_id in read_fields:
            if self.is_readable(read_id):
                continue
            denied = True
            refused.append(read_id)
            if read_id in self.denied:
                continue
            self.denied.add(read_id)
            self.diagnostic("ACCESS_DENIED", fieldId=read_id)
        # The refusal belongs to this read, whether or not the diagnostic is a cache hit.
        self.note_denials(refused)
        if denied:
            self.quote_withheld_reads += 1
            return UNKNOWN
        if any(read_id in self.redacted_fields for read_id in read_fields):
            self.deferred_reads += 1
            return DEFERRED
        # A record or array read carries every member it holds, so a member this device
        # may not read refuses the whole read (`[CANON-3.1.5]`).
        unreadable_member = self.unreadable_member(field)
        if unreadable_member is not None:
            self.note_denials([unreadable_member])
            self.quote_withheld_reads += 1
            return UNKNOWN
        if self.has_redacted_member(field):
            self.deferred_reads += 1
            return DEFERRED
        if any(self.is_quote_withheld(read_id) for read_id in read_fields) or (
            self.has_quote_withheld_member(field)
        ):
            self.quote_withheld_reads += 1
        if field_id in self.computed:
            raw = self.computed[field_id]
            if raw is ABSENT or isinstance(raw, Undetermined):
                return raw
        elif field_id not in self.values:
            return ABSENT
        else:
            raw = self.values[field_id]
        for segment in segments[1:]:
            if not isinstance(raw, dict) or segment not in raw:
                return ABSENT
            raw = raw[segment]
        # `null` is a value, and absence is a different state (`[EXPR-5.1.7]`, `[CTX-3.1.1]`),
        # so an explicit null must survive as null rather than read as absent.
        if field.get("primitive") == "array" and isinstance(raw, list):
            # An array read carries the declared domain of its elements, which is what equality,
            # membership and uniqueness compare under (`MODEL-2.1.14`).
            items = field.get("items") or {}
            element = items.get("primitive") if items else "record"
            return ValueList(list(raw), [element] * len(raw), element)
        return raw

    def declared_domain_of(self, path: str) -> str | None:
        """The primitive a nested path declares, as the artifact states it."""
        field = self.field_for(path)
        return field["primitive"] if field is not None else None

    def domain_of(self, node: dict, value: object) -> str | None:
        """The static domain an operand states (EXPR-5.1.11), or None when it states none."""
        if value is None:
            return "null"
        return self.static_domain(node)

    def static_domain(self, node: dict) -> str | None:
        """The static domain an operand states, from the artifact rather than from its value.

        An arithmetic result carries a domain its operands decide: `%` and `//` are `integer`
        (`EXPR-6.1.4`), `/` is the `decimal` quotient (`EXPR-11.1.5`), and `+`, `-` and `*`
        widen to `decimal` beside one, keep `string` for text concatenation and keep the
        measured unit of a scaled value (`EXPR-11.1.14`). Stating no domain for a computed
        operand made `%` refuse an integer the clauses admit.
        """
        kind = node["kind"]
        if kind == "literal":
            return node.get("domain")
        if kind == "path":
            path = node["path"]
            if path.startswith("context."):
                declared = self.context_roots.get(path[len("context."):])
                return declared["primitive"] if declared is not None else None
            field = self.field_for(path)
            return field["primitive"] if field is not None else None
        if kind != "call":
            return None
        op = node["op"]
        if op in ("%", "//"):
            return "integer"
        if op not in ("+", "-", "*", "/"):
            return RESULT_DOMAINS.get(op)
        domains = [self.static_domain(arg) for arg in node["args"]]
        measured = next((domain for domain in domains if domain in MEASURED_DOMAINS), None)
        if measured is not None and op != "/":
            return measured
        if measured is not None:
            # Two operands of one measured domain answer the bare ratio; a measured value
            # beside a unit-less number keeps its unit (`EXPR-11.1.14`, `EXPR-12.1.8`).
            beside = [domain for domain in domains if domain != measured]
            scaled = len(beside) == 1 and beside[0] in ("integer", "decimal")
            return measured if scaled else "decimal"
        if op in ("+", "*") and len(domains) > 1:
            result = domains[0]
            for domain in domains[1:]:
                result = arithmetic_chain_domain(op, result, domain)
            return result
        if None in domains:
            return None
        if all(domain == "integer" for domain in domains):
            return "integer"
        if any(domain == "decimal" for domain in domains):
            return "decimal"
        return None

    def element_domains(self, value: object) -> list:
        """The declared domain of each element of a list value, when the value carries one."""
        if isinstance(value, ValueList):
            return value.domains
        return [None] * len(value) if isinstance(value, list) else []

    def evaluate_membership(self, left_node: dict, right_node: dict) -> object:
        """`x in xs` (`EXPR-6.1.5`): membership under the equality rule of `EXPR-5.1.10`."""
        left = self.evaluate(left_node)
        # `null` is the authored empty value, and membership of it is undecided rather than
        # false: answering false let `not (x in xs)` pass on a value the rule never examined.
        if left is ABSENT or left is None:
            return UNKNOWN
        if left is UNKNOWN:
            return UNKNOWN
        deferred = left if left is DEFERRED else None
        left_domain = self.domain_of(left_node, left)
        # A `DEFERRED` left cannot match a member, but it still loses to a member this
        # device cannot read, so the members are scanned for `UNKNOWN` either way.
        undetermined: object = deferred if deferred is not None else _NOT_PROPAGATED
        if right_node["kind"] == "list":
            # Membership is existential: a decided match wins without reading later members.
            # Evaluate lazily so a denied or failing tail cannot change the report after `true`.
            for item_node in right_node["items"]:
                element = self.evaluate(item_node)
                if element is ABSENT:
                    element = UNKNOWN
                if isinstance(element, Undetermined):
                    undetermined = fold_undetermined(undetermined, element)
                    continue
                if deferred is None and values_equal(
                    left, element, left_domain, self.domain_of(item_node, element)
                ):
                    return True
            return undetermined if isinstance(undetermined, Undetermined) else False
        right = self.evaluate(right_node)
        if right is ABSENT or right is None:
            return UNKNOWN
        if isinstance(right, Undetermined):
            # A deferred container still loses to a missing local reading of the value.
            return right if right is UNKNOWN or deferred is None else left
        if not isinstance(right, list):
            raise EngineError("in requires a list as its right operand")
        domains = self.element_domains(right)
        for index, element in enumerate(right):
            # An absent member is `UNKNOWN`: the device does not hold the reading, so it
            # cannot say the value is not a member.
            if element is ABSENT:
                element = UNKNOWN
            if isinstance(element, Undetermined):
                undetermined = fold_undetermined(undetermined, element)
                continue
            if deferred is None and values_equal(
                left, element, left_domain, domains[index] if index < len(domains) else None
            ):
                return True
        return undetermined if isinstance(undetermined, Undetermined) else False

    def raw_presence(self, path: str) -> str:
        """The record's presence metadata, without widening an access refusal into absence."""
        segments = path.split(".")
        if segments[0] == "context":
            root = ".".join(segments[1:])
            declared = self.context_roots.get(root)
            if declared is None:
                raise EngineError(f"undeclared context root: {path}")
            if root not in self.context:
                return "undetermined" if declared["nullability"] == "required" else "absent"
            return "null" if self.context[root] is None else "present"
        # The innermost computed declaration wins, then the path descends through its value.
        overlay_index = next(
            (
                index
                for index in range(len(segments), 0, -1)
                if segments[index - 1] in self.computed
            ),
            None,
        )
        field = self.field_for(path)
        if overlay_index is not None:
            raw = self.computed[segments[overlay_index - 1]]
            if raw is ABSENT or isinstance(raw, Undetermined):
                return "undetermined"
            remaining = segments[overlay_index:]
        else:
            field_id = segments[0]
            if field_id not in self.values:
                # A container the submission does not hold may still be one a writer composes:
                # the record holds it because a member of it is computed ([EXPR-9.1.4]).
                return self.composed_presence(field) or "absent"
            raw = self.values[field_id]
            remaining = segments[1:]
        for segment in remaining:
            # A path below a parent that holds no record is absent however many writers name a
            # member of it: the value read has no container to merge into.
            if not isinstance(raw, dict):
                return "absent"
            if segment not in raw:
                return self.composed_presence(field) or "absent"
            raw = raw[segment]
        if raw is None:
            # The submission holds the empty value; a writer that composes a member still makes
            # the container a value, exactly as it does for a container the submission omits.
            return self.composed_presence(field) or "null"
        return "present"

    def composed_presence(self, field: dict | None) -> str | None:
        """`present`/`undetermined` when a writer composes a member of this record, else None.

        The mirror of the runtime's composed-container presence: a refused container is not
        absent when a writer owns one of its members, and a member the device could not produce
        leaves the container undetermined rather than present ([EXPR-9.1.4], [EXPR-9.1.5]).
        """
        if field is None or field.get("primitive") != "record":
            return None
        composed = False
        sentinel: object = _NOT_PROPAGATED
        for member in field.get("fields", []):
            entry = self.computed.get(member["fieldId"], _NOT_COMPOSED)
            if entry is _NOT_COMPOSED:
                nested = self.composed_presence(member)
                if nested is not None:
                    composed = True
                if nested == "undetermined":
                    sentinel = fold_undetermined(sentinel, UNKNOWN)
                continue
            composed = True
            # A stored ABSENT is a writer that produced no value, which is undetermined here
            # exactly as `raw_presence` reads it for a whole computed field; an undetermined
            # entry keeps its own sentinel, and a decided one states nothing further.
            if entry is ABSENT:
                sentinel = fold_undetermined(sentinel, UNKNOWN)
            elif isinstance(entry, Undetermined):
                sentinel = fold_undetermined(sentinel, entry)
        if not composed:
            return None
        return "undetermined" if isinstance(sentinel, Undetermined) else "present"

    def empty_call(self, node: dict) -> object:
        """`empty(x)` (`EXPR-7.2.3`): the emptiness question, never the lift `EXPR-7.2.1` states.

        A path answers absence from presence and content from the value it holds, so a
        genuinely absent path is empty and a redacted or unreadable one keeps the sentinel the
        read produced: a value this device cannot read is never confirmed empty. Reading it is
        what records the field as considered and what raises an access refusal.
        """
        args = node["args"]
        if len(args) != 1:
            raise EngineError("empty takes one argument")
        operand = args[0]
        value = self.evaluate(operand)
        if operand.get("kind") == "path" and not isinstance(value, Undetermined):
            # A writer can compose a member of a container the submission omitted or explicitly
            # nulled. Presence metadata, not the container's wire entry, decides that case.
            presence = self.raw_presence(operand["path"])
            if presence == "present" and (value is ABSENT or value is None):
                return False
            if presence == "undetermined":
                return UNKNOWN
        return empty_value(value)

    def present_call(self, node: dict) -> object:
        """`present(p)` (`EXPR-9.1.4`): a value that is neither absent nor `null`.

        A masked, hidden or stored `write_only` value is still present (`ACCESS-3.1.1`). The
        evaluated read records its refusal, but the answer comes from raw presence metadata rather
        than from the denied value. A redacted or otherwise undetermined path confirms neither
        presence nor absence (`EXPR-9.1.5`).
        """
        args = node["args"]
        if len(args) != 1 or args[0].get("kind") != "path":
            raise EngineError("present takes one path argument")
        operand = self.evaluate(args[0])
        if operand is UNKNOWN:
            return self.raw_presence(args[0]["path"]) == "present"
        return not (operand is ABSENT or operand is None or isinstance(operand, Undetermined))

    def unique_call(self, node: dict) -> object:
        """`is_unique(xs)` and `is_unique(xs, key)` (`EXPR-10.2.5`)."""
        args = node["args"]
        if not 1 <= len(args) <= 2:
            raise EngineError("is_unique takes a list and an optional key path")
        key_node = args[1] if len(args) == 2 else None
        if key_node is not None and key_node.get("kind") != "path":
            raise EngineError("is_unique takes a key path")
        operand = self.evaluate(args[0])
        if isinstance(operand, Undetermined):
            return operand
        if operand is None:
            return UNKNOWN
        if not isinstance(operand, list):
            raise EngineError("is_unique requires a list")
        key_segments = None
        key_domain = None
        if key_node is not None:
            key_segments = key_node["path"].split(".")
            # The key's declared domain is read from the array's own declaration, so a key the
            # artifact declares `decimal` compares numerically (`EXPR-5.1.10`).
            if args[0].get("kind") == "path":
                key_domain = self.declared_domain_of(f"{args[0]['path']}.{key_node['path']}")
        return unique_of_elements(
            list(operand), self.element_domains(operand), key_segments, key_domain
        )

    def contains_call(self, node: dict) -> object:
        """`contains(xs, v)` or `contains(s, p)` (`EXPR-14.1.6`, `EXPR-10.1.1`)."""
        args = node["args"]
        if len(args) != 2:
            raise EngineError("contains takes two arguments")
        container_node, value_node = args
        # A list literal is walked member by member so each member keeps the domain it
        # declared, which is the same equality rule `in` uses.
        if container_node.get("kind") == "list":
            return self.evaluate_membership(value_node, container_node)
        container = self.evaluate(container_node)
        if container is ABSENT:
            return UNKNOWN
        if isinstance(container, Undetermined):
            if container is UNKNOWN:
                return container
            # A deferred container still loses to a missing local reading of the value.
            operand = self.evaluate(value_node)
            if operand is ABSENT:
                return UNKNOWN
            if isinstance(operand, Undetermined) and operand is UNKNOWN:
                return operand
            return container
        if isinstance(container, list):
            value = self.evaluate(value_node)
            if value is ABSENT:
                return UNKNOWN
            if isinstance(value, Undetermined):
                return value
            value_domain = self.domain_of(value_node, value)
            domains = self.element_domains(container)
            for index, element in enumerate(container):
                if isinstance(element, Undetermined):
                    continue
                element_domain = domains[index] if index < len(domains) else None
                if values_equal(value, element, value_domain, element_domain):
                    return True
            return False
        text = string_argument(container, "contains")
        part = self.evaluate(value_node)
        if part is ABSENT:
            return UNKNOWN
        return string_argument(part, "contains") in text

    def bound_value(self, name: str) -> object:
        """The innermost scope's value for a binder name, or `_NOT_BOUND`."""
        for scope in reversed(self.bindings):
            if name in scope:
                return scope[name]
        return _NOT_BOUND

    def comprehension_scope(self, node: dict, source: list, index: int) -> dict[str, object]:
        """The binder bindings in force for one element (`EXPR-10.1.2`).

        At a boundary no neighbour exists, so `$prev` and `$next` are the empty value `null`
        rather than an absent reading.
        """
        element = source[index]
        scope: dict[str, object] = {
            "$it": element,
            "$i": index,
            "$prev": source[index - 1] if index > 0 else None,
            "$next": source[index + 1] if index + 1 < len(source) else None,
        }
        name = (node.get("binder") or {}).get("name")
        if isinstance(name, str):
            scope[name] = element
        return scope

    def projected_values(self, node: dict, keep_elements: bool) -> object:
        """`x in xs: body` over its source, in source order (`EXPR-10.1.2` to `EXPR-10.1.4`).

        `map` projects `valueExpr`; `filter` keeps the elements its predicate passes. An
        element or predicate this device cannot decide makes the produced list undetermined
        rather than silently shorter or partial (`EXPR-10.2.11`, `EXPR-10.2.12`).
        """
        source = self.evaluate(node["source"])
        if isinstance(source, Undetermined):
            return source
        if source is None or source is ABSENT:
            return UNKNOWN
        if not isinstance(source, list):
            raise EngineError("a comprehension source must be a list")
        predicate = node.get("predicate")
        projection = node.get("valueExpr")
        if keep_elements and projection is not None:
            raise EngineError("filter takes a predicate only")
        domains = list_domains(source)
        produced_values: list = []
        produced_domains: list = []
        undetermined: object = _NOT_PROPAGATED
        for index in range(len(source)):
            element = source[index]
            if element is ABSENT:
                element = UNKNOWN
            if isinstance(element, Undetermined):
                undetermined = fold_undetermined(undetermined, element)
                continue
            self.bindings.append(self.comprehension_scope(node, source, index))
            try:
                if predicate is not None:
                    outcome = self.status(self.evaluate(predicate))
                    if outcome == "FAIL":
                        continue
                    if outcome != "PASS":
                        undetermined = fold_undetermined(undetermined, outcome_value(outcome))
                        continue
                if keep_elements:
                    produced_values.append(element)
                    produced_domains.append(domains[index] if index < len(domains) else None)
                    continue
                value = self.evaluate(projection) if projection is not None else element
                if value is ABSENT:
                    value = UNKNOWN
                if isinstance(value, Undetermined):
                    undetermined = fold_undetermined(undetermined, value)
                    continue
                produced_values.append(value)
                produced_domains.append(
                    self.domain_of(projection, value) if projection is not None else None
                )
            finally:
                self.bindings.pop()
        if isinstance(undetermined, Undetermined):
            return undetermined
        return ValueList(
            produced_values,
            produced_domains,
            list_element_domain(source),
        )

    def record_members_call(self, node: dict) -> object:
        """`keys(record)` and `values(record)` over a closed declared record.

        `EXPR-7.1.7`/`EXPR-7.1.8`: the declaration states the members and their order, so an
        omitted member is still a key and contributes no value; the record's own empty value
        and an undecided operand lift rather than answering a list (`EXPR-5.1.12`).
        """
        op = node["op"]
        args = node["args"]
        if len(args) != 1:
            raise EngineError(f"{op} takes one argument")
        operand = args[0]
        if operand.get("kind") != "path":
            raise NotImplemented(f"{op} over a record an expression produced")
        field = self.field_for(operand["path"])
        if field is None or field.get("primitive") != "record":
            raise EngineError(f"{op} requires a closed record")
        value = self.evaluate(operand)
        if isinstance(value, Undetermined):
            return value
        if value is ABSENT or value is None:
            return UNKNOWN
        if not isinstance(value, dict):
            raise EngineError(f"{op} requires a record")
        members = field.get("fields", [])
        if op == "keys":
            keys = [member["fieldId"] for member in members]
            return ValueList(keys, ["string"] * len(keys), "string")
        present = [member for member in members if member["fieldId"] in value]
        domains = [member.get("primitive") for member in present]
        return ValueList(
            [value[member["fieldId"]] for member in present],
            domains,
            common_primitive(domains),
        )

    def evaluate(self, node: dict) -> object:
        kind = node["kind"]
        if kind == "literal":
            return node["value"]
        if kind == "path":
            return self.read_path(node["path"])
        if kind == "list":
            values = [self.evaluate(item) for item in node["items"]]
            return ValueList(
                values, [self.domain_of(item, value) for item, value in zip(node["items"], values)]
            )
        if kind == "comprehension":
            return self.projected_values(node, False)
        if kind == "and":
            outcome = "PASS"
            for arg in node["args"]:
                outcome = and4(outcome, self.status(self.evaluate(arg)))
                if outcome == "FAIL":
                    break
            return outcome_value(outcome)
        if kind == "or":
            outcome = "FAIL"
            for arg in node["args"]:
                outcome = or4(outcome, self.status(self.evaluate(arg)))
                if outcome == "PASS":
                    break
            return outcome_value(outcome)
        if kind == "not":
            return outcome_value(not4(self.status(self.evaluate(node["args"][0]))))
        if kind == "compare" and node["op"] == "in":
            return self.evaluate_membership(node["args"][0], node["args"][1])
        if kind == "compare":
            left = self.evaluate(node["args"][0])
            right = self.evaluate(node["args"][1])
            undetermined: object = _NOT_PROPAGATED
            for operand in (left, right):
                if isinstance(operand, Undetermined):
                    undetermined = fold_undetermined(undetermined, operand)
            if left is ABSENT or right is ABSENT:
                return UNKNOWN
            if isinstance(undetermined, Undetermined):
                return undetermined
            # `null == null` is decided, but an ordering over the authored empty value is not
            # (`EXPR-6.1.2`, `EXPR-8.1.7`).
            if node["op"] not in ("==", "!=") and (left is None or right is None):
                return UNKNOWN
            return compare_values(
                node["op"],
                left,
                right,
                self.domain_of(node["args"][0], left),
                self.domain_of(node["args"][1], right),
            )
        if kind == "if":
            condition = self.status(self.evaluate(node["args"][0]))
            if condition == "UNKNOWN":
                return UNKNOWN
            if condition == "DEFERRED":
                return DEFERRED
            return self.evaluate(node["args"][1] if condition == "PASS" else node["args"][2])
        if kind == "coalesce":
            last: object = ABSENT
            for arg in node["args"]:
                last = self.evaluate(arg)
                if isinstance(last, Undetermined) or (last is not ABSENT and last is not None):
                    return last
            return last
        if kind == "call" and node["op"] in ("+", "-", "*", "/", "%", "//"):
            operands = [self.evaluate(arg) for arg in node["args"]]
            undetermined = propagated(
                [UNKNOWN if operand is ABSENT else operand for operand in operands]
            )
            if isinstance(undetermined, Undetermined):
                return undetermined
            domains = [
                self.domain_of(arg, operand)
                for arg, operand in zip(node["args"], operands)
            ]
            return arithmetic_value(node["op"], operands, domains)
        if kind == "call" and node["op"] == "between":
            operands = []
            for arg in node["args"]:
                evaluated = self.evaluate(arg)
                operands.append(UNKNOWN if evaluated is ABSENT else evaluated)
            undetermined = propagated(operands)
            if isinstance(undetermined, Undetermined):
                return undetermined
            if any(operand is None for operand in operands):
                return UNKNOWN
            domains = [
                self.domain_of(arg, operand)
                for arg, operand in zip(node["args"], operands)
            ]
            value, low, high = operands
            at_least_low = compare_values("<=", low, value, domains[1], domains[0])
            at_most_high = compare_values("<=", value, high, domains[0], domains[2])
            return at_least_low and at_most_high
        if kind == "call" and node["op"] in ("keys", "values"):
            return self.record_members_call(node)
        if kind == "call" and node["op"] in ("map", "filter"):
            args = node["args"]
            if len(args) != 1 or args[0].get("kind") != "comprehension":
                raise EngineError(f"{node['op']} requires a comprehension")
            return self.projected_values(args[0], node["op"] == "filter")
        if kind == "call" and node["op"] == "contains":
            return self.contains_call(node)
        if kind == "call" and node["op"] == "is_unique":
            return self.unique_call(node)
        if kind == "call" and node["op"] == "present":
            return self.present_call(node)
        if kind == "call" and node["op"] == "empty":
            return self.empty_call(node)
        if kind == "call" and node["op"] == "rule_ok_in":
            target = node["args"][0] if node["args"] else None
            if not isinstance(target, dict) or target.get("kind") != "literal":
                raise EngineError("rule_ok_in requires a declared step or section id")
            asking = next(
                (rule for rule in self.schema.get("rules", []) if rule["ruleId"] == self.current_rule_id),
                None,
            )
            outcome = "PASS"
            for rule in rules_in_layout_target(self.schema, str(target["value"]), asking):
                outcome = and4(outcome, self.rule_status_of(rule["ruleId"]))
            return outcome_value(outcome)
        if kind == "call" and node["op"] == "rule_ok":
            target = node["args"][0] if node["args"] else None
            if not isinstance(target, dict) or target.get("kind") != "literal":
                raise EngineError("rule_ok requires a rule identifier")
            return outcome_value(self.rule_status_of(str(target["value"])))
        if kind == "call":
            args = []
            domains = []
            for arg in node["args"]:
                evaluated = self.evaluate(arg)
                args.append(UNKNOWN if evaluated is ABSENT else evaluated)
                domains.append(self.domain_of(arg, evaluated))
            error_path = None
            if node["op"] == "sum" and node["args"]:
                operand = node["args"][0]
                source = operand["source"] if operand.get("kind") == "comprehension" else operand
                if source.get("kind") == "path":
                    error_path = source["path"]
            return apply_builtin(node["op"], args, domains, error_path)
        raise EngineError(f"expression node kind {kind!r} is not part of Expr v1")

    def status(self, value: object) -> str:
        # `null` is a value and an absent path is a state (`EXPR-5.1.7`); both are undecided
        # where an outcome is required, never `false`.
        if value is ABSENT or value is None:
            return "UNKNOWN"
        if isinstance(value, Undetermined):
            return value.kind
        if isinstance(value, bool):
            return "PASS" if value else "FAIL"
        raise EngineError("a rule expression must produce a boolean outcome")

    def params_of(self, declaration: dict, rule_id: str) -> tuple[dict | None, bool]:
        if "params" not in declaration:
            return None, False
        params = {}
        withheld = False
        for name, node in declaration["params"].items():
            taint_mark = self.quote_withheld_reads
            deferred_mark = self.deferred_reads
            try:
                value = self.evaluate(node)
            except EngineError as error:
                # A parameter is message payload, not the rule's outcome (`[EXPR-8.1.8]`):
                # an unrenderable parameter is reported and dropped rather than replacing
                # the verdict the rule's own expression reaches.
                self.engine_error_diagnostic(
                    error, self.running_rule_kind(), ruleId=rule_id
                )
                return None, False
            quote_withheld = self.quote_withheld_reads > taint_mark
            # Message payload, not the rule's outcome (`[EXPR-8.1.8]`, `[RULES-1.1.8]`).
            if value is ABSENT or isinstance(value, Undetermined):
                return None, (
                    withheld or quote_withheld or self.deferred_reads > deferred_mark
                )
            if quote_withheld:
                withheld = True
                continue
            params[name] = value
        if withheld:
            return None, True
        return params, False

    def rule_status_of(self, rule_id: str) -> str:
        """The status of a rule another expression folded, evaluated under its own identity."""
        if rule_id in self.rule_statuses:
            return self.rule_statuses[rule_id]
        rule = next((entry for entry in self.schema.get("rules", []) if entry["ruleId"] == rule_id), None)
        if rule is None:
            raise EngineError(f"undeclared rule: {rule_id}")
        # A server-tier rule is not evaluated on a device that does not hold it, so a gate
        # folding it answers `DEFERRED` rather than the outcome this oracle could compute
        # (`RULES-1.1.6`). Reading its expression here would also read fields the device was
        # stripped of, which the access projection must not name.
        if rule["evaluateOn"] == "server" and self.env.get("tier", "client") != "server":
            self.rule_statuses[rule_id] = "DEFERRED"
            return "DEFERRED"
        saved = self.current_rule_id
        self.current_rule_id = rule_id
        self.rules_in_progress.add(rule_id)
        try:
            status = self.folded_rule_status(rule)
        finally:
            self.rules_in_progress.discard(rule_id)
            self.current_rule_id = saved
        self.rule_statuses[rule_id] = status
        return status

    def folded_rule_status(self, rule: dict) -> str:
        """The status a rule's own result carries, which is what `rule_ok` reads.

        A rule's status is not the lift of its raw expression for every kind. A `compute`
        reports the status of the value it produced (`RULES-2.1.7`): `f_count + 1` is not an
        outcome, so folding the raw expression made a legal `rule_ok("r_compute")` item an
        engine error here while the runtime answered `PASS`. A `gate` or `screen` composes
        items, policy and reasons, which this oracle does not model through a fold, so it
        refuses the question instead of agreeing by accident.
        """
        kind = rule["kind"]
        if kind == "compute":
            field_id = rule.get("fieldId")
            if field_id is None:
                raise NotImplemented("rule_ok over a writer that names no field")
            # The writer shadows later reads (`RULES-2.1.7`), so folding it records the value
            # it produced exactly as evaluating the rule in declaration order would.
            value = self.evaluate(rule["expr"])
            self.computed[field_id] = value
            self.considered[field_id] = {"fieldId": field_id}
            if value is ABSENT:
                return "UNKNOWN"
            if isinstance(value, Undetermined):
                return value.kind
            return "PASS"
        if kind in ("validate", "visible", "required", "enabled"):
            return self.status(self.evaluate(rule["expr"]))
        raise NotImplemented(f"rule_ok over a {kind} rule is not implemented by the oracle")

    def rule_result(
        self,
        rule: dict,
        status: str,
        extra: dict,
        fields: list[dict],
        params: tuple[dict | None, bool],
    ) -> dict:
        param_values, params_withheld = params
        result = {
            "ruleId": rule["ruleId"],
            "ruleHash": canonical_hash(behaviour_of_rule(rule)),
            "kind": rule["kind"],
            "scope": rule["scope"],
            "severity": rule.get("severity", "block"),
            "evaluateOn": rule["evaluateOn"],
            "status": status,
        }
        if "messageKey" in rule:
            result["messageKey"] = rule["messageKey"]
        if param_values is not None:
            result["params"] = param_values
        elif params_withheld:
            result["paramsWithheld"] = True
        if fields:
            result["fields"] = fields
        result.update(extra)
        return result

    def outcome_of(self, rule: dict, node: dict, item_id: str | None = None) -> str:
        """One expression's outcome inside a gate or screen; an error marks it UNKNOWN and
        records ENGINE_ERROR instead of dropping the section (`[EXPR-16.1.1]`)."""
        try:
            return self.status(self.evaluate(node))
        except EngineError as error:
            context = {"ruleId": rule["ruleId"]}
            if item_id is not None:
                context["itemId"] = item_id
            self.engine_error_diagnostic(error, rule["kind"], **context)
            return "UNKNOWN"

    def derived_screen_reasons(self, rule: dict, start: int, read_mark: int) -> list[dict]:
        """The engine causes the screen states, projected from the diagnostics it recorded.

        A diagnostic recorded while another rule was evaluating belongs to that rule
        (`RULES-2.1.12`), and one that names another rule is not this screen's cause. The
        rest are projected to the raw `{ code, messageKey, params? }` a report may state.

        A refusal is reported once per field, so the screen's own read of a masked field may
        be a cache hit with no diagnostic behind it; the denial belongs to the read, so it is
        stated from what this screen's reads observed (`[ACCESS-5.1.1]`).
        """
        reasons = []
        for diagnostic, owner in zip(self.diagnostics[start:], self.diagnostic_owners[start:]):
            if owner is not None and owner != rule["ruleId"]:
                continue
            if "ruleId" in diagnostic and diagnostic["ruleId"] != rule["ruleId"]:
                continue
            reason = {"code": diagnostic["code"], "messageKey": diagnostic["messageKey"]}
            if "params" in diagnostic:
                reason["params"] = diagnostic["params"]
            reasons.append(reason)
        if self.denied_since(read_mark, rule["ruleId"]):
            reasons.append(
                {"code": "ACCESS_DENIED", "messageKey": DIAGNOSTICS["ACCESS_DENIED"][1]}
            )
        return reasons

    def build(self) -> dict:
        results: list[dict] = []
        # Every writer states its value before any ordinary rule reads one (`RULES-2.1.7`), so
        # a chain decides in dependency order however the artifact declares the rules.
        declared = self.schema.get("rules", [])
        writers = [rule for rule in declared if rule["kind"] in ("compute", "defaultCompute")]
        ordinary = [rule for rule in declared if rule["kind"] not in ("compute", "defaultCompute")]
        for index, rule in enumerate([*writers, *ordinary]):
            self.resolving_writers = index < len(writers)
            self.current_rule_id = rule["ruleId"]
            self.rules_in_progress.add(rule["ruleId"])
            fields = read_field_refs(rule_expressions(rule))
            try:
                if rule["evaluateOn"] == "server" and self.env.get("tier", "client") != "server":
                    context = {"ruleId": rule["ruleId"]}
                    if "fieldId" in rule:
                        context["fieldId"] = rule["fieldId"]
                    self.diagnostic("DEFERRED_SERVER_CHECK", **context)
                    # The device ran nothing, so it reports the section it can honestly
                    # state: a gate's item identities as DEFERRED, a screen as DEFERRED
                    # with no reason (`RULES-1.1.6`).
                    if rule["kind"] == "gate" and "gate" in rule:
                        self.gates[rule["ruleId"]] = {
                            "items": [
                                gate_item_result(item, "DEFERRED", None, [])
                                for item in rule["gate"]["items"]
                            ]
                        }
                    if rule["kind"] == "screen":
                        self.screens[rule["ruleId"]] = {"outcome": "DEFERRED", "reasons": []}
                    results.append(self.rule_result(rule, "DEFERRED", {}, fields, (None, False)))
                    continue
                kind = rule["kind"]
                # A gate's own message payload is evaluated only once the gate is in force:
                # an inactive gate reads nothing it would have judged (`RULES-2.1.14`).
                params = (None, False) if kind == "gate" else self.params_of(rule, rule["ruleId"])
                if rule["scope"] in ("item", "array"):
                    raise NotImplemented("row-scoped rules are not implemented")
                if kind in ("compute", "defaultCompute"):
                    if "fieldId" in rule:
                        self.considered[rule["fieldId"]] = {"fieldId": rule["fieldId"]}
                    # A computed default applies only while no override record is active;
                    # with one, the field keeps the value it already holds
                    # (`RULES-2.1.8`).
                    overridden = False
                    if kind == "defaultCompute" and "overrideFieldId" in rule:
                        override = self.read_path(rule["overrideFieldId"])
                        if isinstance(override, Undetermined):
                            status, extra = undetermined_extra(override)
                            results.append(self.rule_result(rule, status, extra, fields, params))
                            continue
                        overridden = override is not ABSENT and override is not None
                    if overridden:
                        current = (
                            self.read_path(rule["fieldId"]) if "fieldId" in rule else ABSENT
                        )
                        if "fieldId" in rule:
                            self.computed[rule["fieldId"]] = current
                        if isinstance(current, Undetermined):
                            status, extra = undetermined_extra(current)
                            results.append(self.rule_result(rule, status, extra, fields, params))
                        else:
                            results.append(
                                self.rule_result(
                                    rule,
                                    "PASS",
                                    self.writer_value_extra(
                                        rule, None if current is ABSENT else current
                                    ),
                                    fields,
                                    params,
                                )
                            )
                        continue
                    value = self.evaluate(rule["expr"])
                    if "fieldId" in rule:
                        self.computed[rule["fieldId"]] = value
                    if value is ABSENT:
                        extra = {"value": None}
                        results.append(self.rule_result(rule, "UNKNOWN", extra, fields, params))
                    elif isinstance(value, Undetermined):
                        status, extra = undetermined_extra(value)
                        results.append(self.rule_result(rule, status, extra, fields, params))
                    else:
                        results.append(
                            self.rule_result(
                                rule, "PASS", self.writer_value_extra(rule, value), fields, params
                            )
                        )
                    continue
                if kind == "gate":
                    declaration = rule.get("gate")
                    if declaration is None:
                        raise EngineError("gate rule declares no items")
                    # The condition's own refusals are the gate's too, so its read window opens
                    # before it is decided. An inactive gate returns first: switching a gate off
                    # is never turned into a refusal.
                    condition_mark = self.denial_mark()
                    active = True
                    if "activeWhen" in declaration:
                        # Only a decided false switches a gate off: an UNKNOWN or DEFERRED
                        # condition leaves it in force (`RULES-2.1.14`).
                        active = self.outcome_of(rule, declaration["activeWhen"]) != "FAIL"
                    condition_denied = self.denied_since(condition_mark, rule["ruleId"])
                    if not active:
                        self.gates[rule["ruleId"]] = {"active": False}
                        results.append(self.rule_result(rule, "PASS", {}, fields, (None, False)))
                        continue
                    # Message arguments are payload, so their reads stay outside the window.
                    item_params = [
                        self.params_of(item, rule["ruleId"]) for item in declaration["items"]
                    ]
                    read_mark = self.denial_mark()
                    items = [
                        gate_item_result(
                            item,
                            self.outcome_of(rule, item["expr"], item["itemId"]),
                            item_params[index][0],
                            read_field_refs(item_expressions(item)),
                            item_params[index][1],
                        )
                        for index, item in enumerate(declaration["items"])
                    ]
                    composed = and_all(
                        [self.outcome_of(rule, rule["expr"])] + [item["status"] for item in items]
                    )
                    # A refusal is the client's limitation, not the rule's verdict, so the gate's
                    # declared policy decides what it means. The gate's own reads are read from
                    # the denial log: a field refused earlier yields a cache hit with no new
                    # diagnostic, and deriving the verdict from the diagnostic stream made it
                    # depend on which rule happened to run first.
                    denied = list(
                        dict.fromkeys(
                            [*condition_denied, *self.denied_since(read_mark, rule["ruleId"])]
                        )
                    )
                    # A hard gate declares no policy; a non-hard gate's undeclared policy is
                    # `block`, so a missing member can never be read as permission.
                    policy = (
                        None
                        if declaration.get("hard", True)
                        else declaration.get("onReadOnlyError")
                    )
                    status = gate_status_under_policy(policy, composed) if denied else composed
                    if status == "UNKNOWN":
                        context = {"ruleId": rule["ruleId"]}
                        if "fieldId" in rule:
                            context["fieldId"] = rule["fieldId"]
                        # The gate's own undecidedness is the gate's cause, so it states the
                        # gate's effective severity and a `warn`/`info` gate does not block
                        # through it (`RULES-1.1.5`, `RULES-2.1.2`).
                        self.diagnostic(
                            "UNDETERMINED", rule.get("severity", "block"), **context
                        )
                    self.gates[rule["ruleId"]] = {"items": items}
                    params = self.params_of(rule, rule["ruleId"])
                    results.append(self.rule_result(rule, status, {}, fields, params))
                    continue
                if kind == "screen":
                    start = len(self.diagnostics)
                    read_mark = self.denial_mark()
                    base = self.outcome_of(rule, rule["expr"])
                    refer = (
                        self.outcome_of(rule, rule["referWhen"])
                        if "referWhen" in rule
                        else "FAIL"
                    )
                    outcome = fold_screen(base, refer)
                    declared = []
                    for reason in rule.get("reasons", []):
                        # Only a definite true states an author's reason: an undecided
                        # condition claims nothing (`RULES-2.1.3`).
                        if self.outcome_of(rule, reason["when"]) != "PASS":
                            continue
                        reason_params, reason_withheld = self.params_of(reason, rule["ruleId"])
                        entry = {"code": reason["code"], "messageKey": reason["messageKey"]}
                        if reason_params is not None:
                            entry["params"] = reason_params
                        elif reason_withheld:
                            entry["paramsWithheld"] = True
                        declared.append(entry)
                    self.screens[rule["ruleId"]] = {
                        "outcome": outcome,
                        "reasons": dedupe_reasons(
                            [*declared, *self.derived_screen_reasons(rule, start, read_mark)]
                        ),
                    }
                    # A screen's decision is the rule's verdict: SCREEN_REFER folds to
                    # FAIL, and the two undecided states keep their own (`RULES-2.1.3`).
                    results.append(self.rule_result(rule, screen_status(outcome), {}, fields, params))
                    continue
                if kind == "validate" and "messageKey" not in rule:
                    raise EngineError("validate rule declares no messageKey")
                status = self.status(self.evaluate(rule["expr"]))
                if rule["kind"] == "visible":
                    self.rule_statuses[rule["ruleId"]] = status
                if rule["kind"] == "required" and status == "UNKNOWN":
                    context = {"ruleId": rule["ruleId"]}
                    if "fieldId" in rule:
                        context["fieldId"] = rule["fieldId"]
                    self.diagnostic("REQUIRED_UNKNOWN", **context)
                results.append(self.rule_result(rule, status, {}, fields, params))
            except EngineError as error:
                self.engine_error_diagnostic(error, rule["kind"], ruleId=rule["ruleId"])
                extra = (
                    {"value": None}
                    if rule["kind"] in ("compute", "defaultCompute")
                    else {}
                )
                # The runtime states no dependency set for a rule that raised: the refusal
                # replaced the result, and a consumer must not recompute from a partial one.
                failed = self.rule_result(rule, "UNKNOWN", extra, [], (None, False))
                if "messageKey" not in failed and rule["kind"] == "validate":
                    failed_message_key = DIAGNOSTICS["ENGINE_ERROR"][1]
                    failed["messageKey"] = failed_message_key
                results.append(failed)
            finally:
                self.rules_in_progress.discard(rule["ruleId"])
        self.resolving_writers = False
        self.current_rule_id = None

        # The report's status is the fold of every block-severity rule and every
        # block-severity diagnostic: an unresolved fact must not leave the report saying
        # PASS over it (`spec/semantics/canonical-v1.md`). A `FAIL` that states a branch is a
        # whole and valid record and contributes nothing (`RULES-1.1.5`).
        block_statuses = [
            result["status"]
            for result in results
            if result["severity"] == "block"
            and not (result["status"] == "FAIL" and result["kind"] in BRANCH_FAIL_KINDS)
        ]
        block_statuses.extend(
            "UNKNOWN" for diagnostic in self.diagnostics if diagnostic["severity"] == "block"
        )
        body = {
            "schemaId": self.schema["schemaId"],
            "schemaVersion": self.schema["schemaVersion"],
            "exprVersion": self.schema["exprVersion"],
            "behaviorHash": behaviour_hash(self.schema),
            "status": and_all(block_statuses),
            "accessVersion": self.env.get("accessVersion", 0),
            "access": sorted(
                (
                    {"fieldId": ref["fieldId"], "access": self.access.get(ref["fieldId"], "read_only")}
                    for ref in self.considered.values()
                ),
                key=lambda entry: entry["fieldId"],
            ),
            "rules": sorted(results, key=lambda result: result["ruleId"]),
        }
        if self.gates:
            body["gates"] = {key: self.gates[key] for key in sorted(self.gates)}
        if self.screens:
            body["screens"] = {key: self.screens[key] for key in sorted(self.screens)}
        if "primaryGateId" in self.schema:
            body["primaryGateId"] = self.schema["primaryGateId"]
        if "primaryScreenId" in self.schema:
            body["primaryScreenId"] = self.schema["primaryScreenId"]
        # The report's diagnostic order (CANON-3.1.6): (code, ruleId, fieldId, itemId), an
        # absent member before every present one, with the diagnostic's own canonical text as
        # the final tiebreak. An identifier starts with a letter, so "" sorts first.
        body["diagnostics"] = sorted(
            self.diagnostics,
            key=lambda diagnostic: (
                diagnostic["code"],
                diagnostic.get("ruleId", ""),
                diagnostic.get("fieldId", ""),
                diagnostic.get("itemId", ""),
                canonical_json(diagnostic),
            ),
        )
        body["lookups"] = []
        return {**body, "reportHash": canonical_hash(body)}


def undetermined_extra(sentinel: Undetermined) -> tuple[str, dict]:
    """The status and value an undetermined computed value carries.

    The report states the fact once: the rule's kind says a value was computed and its
    status says the value is undetermined, so a consumer derives the rest rather than
    reading a second flag that could disagree with the status (RULES-2.1.7).
    """
    return sentinel.kind, {"value": None}


def gate_status_under_policy(policy: str | None, status: str) -> str:
    """What a gate's declared read-only policy makes of a decision a refusal limited.

    A hard gate declares no policy, and silence is `block`: a client that could not read what
    the gate judges has not passed it (`RULES-2.1.9`). A policy never overrules a genuine
    `FAIL`, because the gate failed for a reason that has nothing to do with the refusal.
    """
    if policy is None or policy == "block":
        return "FAIL"
    if policy == "warn":
        return "FAIL" if status == "FAIL" else "PASS"
    if policy == "defer":
        return "FAIL" if status == "FAIL" else "DEFERRED"
    raise EngineError(f"unknown read-only policy {policy}")


def and4(left: str, right: str) -> str:
    if "FAIL" in (left, right):
        return "FAIL"
    if "UNKNOWN" in (left, right):
        return "UNKNOWN"
    if "DEFERRED" in (left, right):
        return "DEFERRED"
    return "PASS"


def or4(left: str, right: str) -> str:
    if "PASS" in (left, right):
        return "PASS"
    if "UNKNOWN" in (left, right):
        return "UNKNOWN"
    if "DEFERRED" in (left, right):
        return "DEFERRED"
    return "FAIL"


def not4(outcome: str) -> str:
    return {"PASS": "FAIL", "FAIL": "PASS", "UNKNOWN": "UNKNOWN", "DEFERRED": "DEFERRED"}[outcome]


def and_all(outcomes: list[str]) -> str:
    result = "PASS"
    for outcome in outcomes:
        result = and4(result, outcome)
    return result


#: The five screen states in their precedence, highest first (`RULES-2.1.3`).
SCREEN_RANK = {
    "UNKNOWN": 4,
    "DEFERRED": 3,
    "SCREEN_FAIL": 2,
    "SCREEN_REFER": 1,
    "SCREEN_PASS": 0,
}


def screen_state(outcome: str) -> str:
    """A base outcome as the screen state it decides."""
    if outcome == "PASS":
        return "SCREEN_PASS"
    if outcome == "FAIL":
        return "SCREEN_FAIL"
    return outcome


def fold_screen(base: str, refer: str) -> str:
    """A screen's five-state outcome from its base expression and `referWhen`."""
    base_state = screen_state(base)
    if refer == "FAIL":
        return base_state
    refer_state = "SCREEN_REFER" if refer == "PASS" else refer
    return refer_state if SCREEN_RANK[refer_state] > SCREEN_RANK[base_state] else base_state


def screen_status(outcome: str) -> str:
    """The rule status a screen outcome reports (`RULES-2.1.3`)."""
    if outcome == "SCREEN_PASS":
        return "PASS"
    if outcome in ("SCREEN_FAIL", "SCREEN_REFER"):
        return "FAIL"
    return outcome


def dedupe_reasons(reasons: list[dict]) -> list[dict]:
    """Reasons without repeats, keeping the first statement of each."""
    seen: set[str] = set()
    kept: list[dict] = []
    for reason in reasons:
        token = canonical_json(reason)
        if token in seen:
            continue
        seen.add(token)
        kept.append(reason)
    return kept


def outcome_value(outcome: str) -> object:
    return {"PASS": True, "FAIL": False, "UNKNOWN": UNKNOWN, "DEFERRED": DEFERRED}[outcome]


#: The members each declaration site states as presentation, never what it decides.
#:
#: A member belongs to a *site*, not to a name: `titleKey` names a message a document shows,
#: but it is also a legal message argument name and a record value may carry any member at
#: all, so matching by name at every depth dropped behaviour the pin exists to cover. The
#: projection is by inclusion — everything a declaration states is behaviour unless its own
#: site names it here (`CANON-3.1.2`).
SCHEMA_PRESENTATION = (
    "layout",
    "messages",
    "locales",
    "defaultLocale",
    "titleKey",
    # The root designation is a presentation decision (`RULES-2.1.13`, `RULES-5.1.2`).
    "primaryGateId",
    "primaryScreenId",
)

#: A rule's embedded vectors are authoring evidence and its `note` is author-facing
#: documentation; neither is a decision the artifact makes.
RULE_PRESENTATION = ("testCases", "note")

#: The field-site hints a renderer paints, plus the authored `rowsFrom` text whose compiled
#: AST is the decision (`MODEL-2.1.16`, `MODEL-2.1.22`).
FIELD_PRESENTATION = (
    "labelKey",
    "descriptionKey",
    "placeholderKey",
    "rowsFromSource",
    "minimum",
    "maximum",
    "step",
)

OPTION_PRESENTATION = ("labelKey",)
SUGGESTION_PRESENTATION = ("labelKey",)

#: The artifact members the payload states separately, or names how it was packaged.
#: `producerVersion` is the release stamp and `target` names the tier: two artifacts that
#: decide the same record the same way share a `behaviorHash` whether they run on a device or
#: a server, and where a target changes what the artifact carries the rules already differ.
ARTIFACT_EXCLUSIONS = SCHEMA_PRESENTATION + ("rules", "producerVersion", "target")


def own_members(declaration: dict, presentation: tuple) -> dict:
    """One declaration's own members, with the members its site states as presentation out."""
    return {key: value for key, value in declaration.items() if key not in presentation}


def project_field_list(fields: list) -> list:
    """A declaration list of fields, in `fieldId` order, so where one sits is not behaviour."""
    projected = [project_field(field) for field in fields]
    return sorted(projected, key=lambda field: field["fieldId"])


def project_field(field: dict) -> dict:
    projected = own_members(field, FIELD_PRESENTATION)
    if "fields" in field:
        projected["fields"] = project_field_list(field["fields"])
    if "options" in field:
        projected["options"] = [project_option(option) for option in field["options"]]
    return projected


def project_option(option: dict) -> dict:
    projected = own_members(option, OPTION_PRESENTATION)
    if "suggests" in option:
        projected["suggests"] = [project_suggestion(item) for item in option["suggests"]]
    return projected


def project_suggestion(suggestion: dict) -> dict:
    return own_members(suggestion, SUGGESTION_PRESENTATION)


def project_rule(rule: dict) -> dict:
    """A rule's whole meaning: every member except its own site's presentation members.

    `params` is a message's argument binding, so its member names are the message's argument
    names and it stays opaque data, exactly as a gate, a gate item and a screen reason do.
    """
    projected = own_members(rule, RULE_PRESENTATION)
    if "suggests" in rule:
        projected["suggests"] = [project_suggestion(item) for item in rule["suggests"]]
    return projected


def behaviour_of_rule(rule: dict) -> dict:
    return project_rule(rule)


def behaviour_artifact(schema: dict) -> dict:
    """The artifact's behaviour members, projected by declaration site (`CANON-3.1.2`).

    Everything a compiled artifact states is behaviour unless its own site names it as
    presentation: forgetting to exclude a presentation member is visible and test-caught,
    while forgetting to include a behavioural one would silently weaken the pin. `rules` is
    left out here because each rule is hashed on its own below, so a revision diff still
    names the rules that moved.
    """
    projected = own_members(schema, ARTIFACT_EXCLUSIONS)
    if isinstance(schema.get("fields"), list):
        projected["fields"] = project_field_list(schema["fields"])
    return projected


def behaviour_hash(schema: dict) -> str:
    rules = sorted(
        (
            {"ruleId": rule["ruleId"], "ruleHash": canonical_hash(behaviour_of_rule(rule))}
            for rule in schema.get("rules", [])
        ),
        key=lambda entry: entry["ruleId"],
    )
    return canonical_hash({"artifact": behaviour_artifact(schema), "rules": rules})


def without_report_hash(report: dict) -> dict:
    return {key: value for key, value in report.items() if key != "reportHash"}


def vector_paths(corpus: Path) -> list[Path]:
    """Every corpus vector, discovered rather than named, in a stable order.

    A corpus directory names its vector either `<name>.vector.json` or `vector.json`, so
    discovery accepts both and never needs a vector's id to find it.
    """
    paths = set(corpus.rglob("*.vector.json"))
    paths.update(corpus.rglob("vector.json"))
    return sorted(paths)


def inside_corpus(corpus: Path, path: Path) -> bool:
    """Whether a path the manifest names stays inside the corpus it is relative to.

    The oracle's only inputs are the documents under `spec/`, and that is what makes an
    agreement evidence: a path that climbs out of the corpus could reach a compiled artifact
    or a report captured from the engine under test, and the run would still print
    "reproduced independently". Discovery confines itself to the corpus, so a manifest entry
    that does not is a defect in the fixture rather than a fixture.
    """
    try:
        path.resolve().relative_to(corpus.resolve())
    except ValueError:
        return False
    return True


def load_vector(path: Path, corpus: Path) -> tuple[dict, dict]:
    """The vector and the compiled artifact it names, resolved beside the vector."""
    vector = json.loads(path.read_text(encoding="utf-8"))
    schema_name = vector["schema"]
    schema_path = path.parent / schema_name
    if not inside_corpus(corpus, schema_path):
        raise EngineError(
            f"schema {schema_name} resolves outside the corpus, and the oracle reads spec/ only"
        )
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    return vector, schema


def emit(path: Path) -> int:
    corpus = Path(__file__).resolve().parents[1]
    vector, schema = load_vector(path, corpus)
    print(json.dumps(Report(schema, vector).build(), indent=2, ensure_ascii=False))
    return 0


MANIFEST_PATH = "manifest.json"
REPORT_SHAPE_PATH = "report-shape.json"
HASH_SOURCES = ("python", "hand", "illustrative")


def read_json_object(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))


def is_object(value: object) -> bool:
    return isinstance(value, dict)


def report_shape_problems(report: dict, shape: dict) -> list[str]:
    """The report's members, in the order the shape declares, and never a singular section."""
    problems: list[str] = []
    expected = [member for member in shape["members"] if member in report]
    if list(report) != expected:
        problems.append(
            f"report members {list(report)} are not the declared shape {expected}"
        )
    missing = [member for member in shape["required"] if member not in report]
    if missing:
        problems.append(f"report omits required member(s) {missing}")
    for singular in ("gate", "screen"):
        if singular in report:
            problems.append(f"report carries the singular member {singular!r}")
    return problems


def verify_report_shape(report: dict, shape: dict, path: Path) -> bool:
    problems = report_shape_problems(report, shape)
    for problem in problems:
        print(f"{path}: {problem}", file=sys.stderr)
    return not problems


def committed_hash_problems(expected: dict, path: Path) -> list[str]:
    """The committed report must at least be internally consistent with its own digest."""
    digest = sha256_hex(canonical_json(without_report_hash(expected)))
    if digest == expected.get("reportHash"):
        return []
    return [
        f"{path}: committed reportHash {expected.get('reportHash')} is not sha256 of its own body ({digest})"
    ]


def hand_derivation_problems(entry: dict, expected: dict, path: Path) -> list[str]:
    """A `hand` hash is only replayable when its derivation is executable text."""
    derivation = entry.get("derivation")
    if not isinstance(derivation, str) or derivation == "":
        return [
            f"{path}: hashSource is 'hand' but the entry carries no executable derivation"
        ]
    problems: list[str] = []
    try:
        body = json.loads(derivation)
    except json.JSONDecodeError:
        return [f"{path}: the hand derivation is not JSON text"]
    if canonical_json(body) != derivation:
        problems.append(f"{path}: the hand derivation is not canonical JSON text")
    if body != without_report_hash(expected):
        problems.append(f"{path}: the hand derivation is not the committed report body")
    if sha256_hex(derivation) != expected.get("reportHash"):
        problems.append(f"{path}: the hand derivation does not hash to the committed reportHash")
    return problems


def verify_entry(corpus: Path, entry: dict, shape: dict) -> tuple[bool, bool]:
    """One manifest entry: the report it declares, and whether it counts toward the claim."""
    relative = entry["path"]
    path = corpus / relative
    if not inside_corpus(corpus, path):
        print(
            f"{relative} resolves outside the corpus, and the oracle reads spec/ only",
            file=sys.stderr,
        )
        return False, False
    if not path.exists():
        print(f"{relative} is listed in {MANIFEST_PATH} but is not in the tree", file=sys.stderr)
        return False, False
    try:
        vector, schema = load_vector(path, corpus)
    except EngineError as error:
        print(f"{relative}: {error}", file=sys.stderr)
        return False, False
    except NotImplemented as error:
        print(f"{relative}: the oracle cannot derive this vector: {error}", file=sys.stderr)
        return False, False
    expected = vector.get("expectedReport")
    if not is_object(expected):
        print(f"{path} carries no expectedReport to verify", file=sys.stderr)
        return False, False
    source = entry.get("hashSource")
    if source not in HASH_SOURCES:
        print(f"{path}: hashSource {source!r} is not one of {', '.join(HASH_SOURCES)}", file=sys.stderr)
        return False, False

    shape_problems = [f"{path}: {problem}" for problem in report_shape_problems(expected, shape)]
    if source == "python" and shape_problems:
        # Canonical comparison deliberately ignores member order, so the committed fixture
        # needs the same explicit shape check as the report the oracle just assembled.
        for problem in shape_problems:
            print(problem, file=sys.stderr)
        return False, False
    if source == "hand":
        problems = [*shape_problems, *hand_derivation_problems(entry, expected, path)]
        for problem in problems:
            print(problem, file=sys.stderr)
        return not problems, False
    if source == "illustrative":
        problems = [*shape_problems, *committed_hash_problems(expected, path)]
        for problem in problems:
            print(problem, file=sys.stderr)
        return not problems, False

    # A `python` vector is golden: the oracle derives the report itself from the artifact and
    # the declared input, so a disagreement is the oracle's or the engine's defect, never a
    # fixture this script copied.
    try:
        report = Report(schema, vector).build()
    except NotImplemented as error:
        # The oracle cannot derive this entry at all. Certifying it would count an
        # unimplemented operation as evidence, which is exactly what a refusal vector that
        # commits `ENGINE_ERROR` would otherwise conceal.
        print(f"{path}: the oracle cannot derive this vector: {error}", file=sys.stderr)
        return False, False
    if not verify_report_shape(report, shape, path):
        return False, False
    recomputed = sha256_hex(canonical_json(without_report_hash(report)))
    if recomputed != report["reportHash"]:
        print(
            f"internal inconsistency for {path}: reportHash {report['reportHash']} != {recomputed}",
            file=sys.stderr,
        )
        return False, False
    if canonical_json(report) != canonical_json(expected):
        print("the independently computed report differs from the vector:", file=sys.stderr)
        print(f"vector: {path}", file=sys.stderr)
        print(f"computed: {canonical_json(report)}", file=sys.stderr)
        print(f"expected: {canonical_json(expected)}", file=sys.stderr)
        return False, False
    print(
        f"{vector.get('vectorId', path.parent.name)} reportHash "
        f"{report['reportHash']} reproduced independently"
    )
    return True, True


def unlisted_problems(corpus: Path, listed: set[str]) -> list[str]:
    """Every vector on disk must be registered, so a new fixture cannot skip the manifest."""
    problems: list[str] = []
    for path in vector_paths(corpus):
        relative = path.relative_to(corpus).as_posix()
        if relative not in listed:
            problems.append(f"{relative} is a corpus vector that {MANIFEST_PATH} does not list")
    return problems


def main(argv: list[str]) -> int:
    corpus = Path(__file__).resolve().parents[1]
    if "--emit" in argv:
        index = argv.index("--emit")
        if index + 1 >= len(argv) or len(argv) != index + 2:
            print("usage: compute_golden_hash.py [--emit <vector path>]", file=sys.stderr)
            return 2
        try:
            return emit(Path(argv[index + 1]))
        except NotImplemented as error:
            print(f"{argv[index + 1]}: the oracle cannot derive this vector: {error}", file=sys.stderr)
            return 1
    if argv:
        print("usage: compute_golden_hash.py [--emit <vector path>]", file=sys.stderr)
        return 2
    manifest_path = corpus / MANIFEST_PATH
    shape_path = corpus / REPORT_SHAPE_PATH
    for required in (manifest_path, shape_path):
        if not required.exists():
            print(f"{required.name} is missing beside the vectors", file=sys.stderr)
            return 1
    manifest = read_json_object(manifest_path)
    shape = read_json_object(shape_path)
    if not is_object(manifest) or not isinstance(manifest.get("vectors"), list):
        print(f"{MANIFEST_PATH}: expected an object with a `vectors` list", file=sys.stderr)
        return 1
    if not is_object(shape) or not isinstance(shape.get("members"), list):
        print(f"{REPORT_SHAPE_PATH}: expected an object with a `members` list", file=sys.stderr)
        return 1
    entries = manifest["vectors"]
    listed: set[str] = set()
    problems: list[str] = []
    for entry in entries:
        if not isinstance(entry, dict) or not isinstance(entry.get("path"), str):
            continue
        relative = entry["path"]
        # The verified count is the claim, so a path registered twice would state one vector's
        # evidence twice rather than adding coverage.
        if relative in listed:
            problems.append(f"{relative} is registered in {MANIFEST_PATH} twice")
        listed.add(relative)
    problems.extend(unlisted_problems(corpus, listed))
    for problem in problems:
        print(problem, file=sys.stderr)
    # Every vector is verified, not only until the first difference, so one run reports
    # every report that moved.
    verified: list[bool] = []
    claimed = 0
    for entry in entries:
        ok, counts = verify_entry(corpus, entry, shape)
        verified.append(ok)
        claimed += 1 if counts else 0
    if not entries:
        print(f"{MANIFEST_PATH} lists no vectors", file=sys.stderr)
        return 1
    if not all(verified) or problems:
        return 1
    print(
        f"{claimed} of {len(entries)} manifest vectors verified independently; "
        f"{len(entries) - claimed} recorded with another provenance and excluded from the golden claim"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
