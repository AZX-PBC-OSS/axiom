import type { MoneyValue } from '@azx-pbc/axiom-runtime';
import { formCopy, useFormCopy } from '@azx-pbc/axiom-web';
import type { FormCopy } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import { useState } from 'react';

/**
 * Six capabilities the owner could not find, each as a live record on this page.
 *
 * The demos are deliberately self-contained: every value is in React state, every result is
 * computed from that state on the current render, and changing a control changes the result
 * immediately. They are a teaching surface, not a second product — the forms themselves are the
 * compiled fixtures in the gallery.
 */

interface DemoRow {
  readonly id: number;
  readonly description: string;
  readonly quantity: number;
  readonly unitPriceMinor: bigint;
}

const INITIAL_ROWS: readonly DemoRow[] = [
  { id: 1, description: 'Inspection', quantity: 2, unitPriceMinor: 12_500n },
  { id: 2, description: 'Written report', quantity: 1, unitPriceMinor: 8_000n },
  { id: 3, description: 'Travel', quantity: 3, unitPriceMinor: 4_500n },
];

const RATES = [
  { id: 'metro', label: 'Metro', ratePercent: 5n },
  { id: 'regional', label: 'Regional', ratePercent: 8n },
  { id: 'remote', label: 'Remote', ratePercent: 12n },
] as const;

type RegionId = (typeof RATES)[number]['id'];

function formatDemoMoney(
  display: FormCopy['display'],
  minor: bigint | number,
  currency = 'AUD',
  scale = 2,
): string {
  const value: MoneyValue = { minor: String(minor), currency, scale };
  return display(value) ?? `${currency} ${String(minor)}`;
}

function formatMinorInput(minor: bigint): string {
  const negative = minor < 0n;
  const digits = String(negative ? -minor : minor).padStart(3, '0');
  const whole = digits.slice(0, -2);
  const fraction = digits.slice(-2);
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

function moneyFromText(text: string): MoneyValue | undefined {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (match === null) return undefined;
  const whole = match[1] ?? '0';
  const fraction = (match[2] ?? '').padEnd(2, '0');
  return { minor: `${whole}${fraction}`, currency: 'AUD', scale: 2 };
}

function sumMinor(amounts: readonly MoneyValue[]): bigint {
  return amounts.reduce((total, amount) => total + BigInt(amount.minor), 0n);
}

function rowTotal(row: DemoRow): bigint {
  return BigInt(row.quantity) * row.unitPriceMinor;
}

const INITIAL_AMOUNTS: readonly MoneyValue[] = [
  { minor: '12000', currency: 'AUD', scale: 2 },
  { minor: '4550', currency: 'AUD', scale: 2 },
];

function DemoSection({
  id,
  title,
  explanation,
  result,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly explanation: string;
  readonly result: string;
  readonly children: ReactElement;
}): ReactElement {
  return (
    <section className="demo" data-capability-demo={id} aria-labelledby={`demo-${id}`}>
      <h3 id={`demo-${id}`}>{title}</h3>
      <p>{explanation}</p>
      <p className="demo__result" data-demo-result={id}>
        {result}
      </p>
      {children}
    </section>
  );
}

export function CapabilitiesPanel({
  locale,
}: {
  readonly locale?: string | undefined;
} = {}): ReactElement {
  const contextCopy = useFormCopy();
  const display = locale === undefined ? contextCopy.display : formCopy(locale).display;
  const formatAmount = (minor: bigint | number, currency = 'AUD', scale = 2): string =>
    formatDemoMoney(display, minor, currency, scale);
  const [amounts, setAmounts] = useState<readonly MoneyValue[]>(INITIAL_AMOUNTS);
  const [draft, setDraft] = useState('12.50');
  const [rows, setRows] = useState<readonly DemoRow[]>(INITIAL_ROWS);
  const [nextId, setNextId] = useState(4);
  const [accessNeeded, setAccessNeeded] = useState(false);
  const [region, setRegion] = useState<RegionId>('regional');
  const draftMoney = moneyFromText(draft);
  const lineTotal = rows.reduce((total, row) => total + rowTotal(row), 0n);
  const quantityOverTwo = rows.filter((row) => row.quantity > 2).length;
  const allPriced = rows.every((row) => row.unitPriceMinor > 0n);
  const anyBulk = rows.some((row) => row.quantity >= 3);
  const rate = RATES.find((entry) => entry.id === region) ?? RATES[1];
  const fee = (lineTotal * rate.ratePercent + 50n) / 100n;

  const changeQuantity = (id: number, quantity: number): void => {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, quantity: Math.max(1, quantity) } : row)),
    );
  };

  const changePrice = (id: number, text: string): void => {
    const money = moneyFromText(text);
    if (money === undefined) return;
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, unitPriceMinor: BigInt(money.minor) } : row)),
    );
  };

  return (
    <section aria-labelledby="capabilities-title" data-capabilities-view="">
      <h2 id="capabilities-title">Capabilities</h2>
      <p className="lede">
        Six live records on this page. Change a value and the result beside it follows; nothing here
        is a screenshot.
      </p>

      <div className="demo-grid">
        <DemoSection
          id="money-list"
          title="Typed list of money"
          explanation="A list whose entries are money values with a currency and a scale, not floats."
          result={`${String(amounts.length)} entries · total ${formatAmount(sumMinor(amounts))}`}
        >
          <div>
            <ul className="demo__money">
              {amounts.map((amount, index) => (
                <li key={`${amount.minor}:${String(index)}`}>
                  <span>{display(amount) ?? `${amount.currency} ${amount.minor}`}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAmounts((current) => current.filter((_, at) => at !== index));
                    }}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <div className="demo__line">
              <label htmlFor="demo-money-input">Add an amount</label>
              <input
                id="demo-money-input"
                inputMode="decimal"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                }}
              />
              <button
                type="button"
                disabled={draftMoney === undefined}
                onClick={() => {
                  if (draftMoney === undefined) return;
                  setAmounts((current) => [...current, draftMoney]);
                  setDraft('');
                }}
              >
                Add
              </button>
            </div>
          </div>
        </DemoSection>

        <DemoSection
          id="rows"
          title="Table of rows"
          explanation="A repeating record with named columns, edited row by row."
          result={`${String(rows.length)} rows · ${formatAmount(lineTotal)} of line totals`}
        >
          <div>
            <table className="demo-table" data-demo-rows="">
              <caption>Quote lines</caption>
              <thead>
                <tr>
                  <th scope="col">Description</th>
                  <th scope="col">Qty</th>
                  <th scope="col">Unit price</th>
                  <th scope="col">Line total</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} data-demo-row={row.id}>
                    <th scope="row">{row.description}</th>
                    <td>
                      <input
                        aria-label={`Quantity for ${row.description}`}
                        type="number"
                        min={1}
                        value={row.quantity}
                        onChange={(event) => {
                          changeQuantity(row.id, Number(event.target.value));
                        }}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Unit price for ${row.description}`}
                        inputMode="decimal"
                        value={formatMinorInput(row.unitPriceMinor)}
                        onChange={(event) => {
                          changePrice(row.id, event.target.value);
                        }}
                      />
                    </td>
                    <td>{formatAmount(rowTotal(row))}</td>
                    <td>
                      <button
                        type="button"
                        onClick={() => {
                          setRows((current) => current.filter((entry) => entry.id !== row.id));
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              type="button"
              onClick={() => {
                setRows((current) => [
                  ...current,
                  {
                    id: nextId,
                    description: `Line ${String(nextId)}`,
                    quantity: 1,
                    unitPriceMinor: 5_000n,
                  },
                ]);
                setNextId((value) => value + 1);
              }}
            >
              Add row
            </button>
          </div>
        </DemoSection>

        <DemoSection
          id="aggregate"
          title="Aggregate over rows"
          explanation="A total and a count are folded from the rows, not typed in by hand."
          result={`${String(rows.length)} rows · total ${formatAmount(lineTotal)}`}
        >
          <dl className="facts">
            <div>
              <dt>Rows</dt>
              <dd data-demo-count="">{rows.length}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd data-demo-total="">{formatAmount(lineTotal)}</dd>
            </div>
          </dl>
        </DemoSection>

        <DemoSection
          id="iteration"
          title="Iteration with a condition"
          explanation="The rows are walked with count_where, all and any; each result is a fact about this record."
          result={`${String(quantityOverTwo)} over two · all priced: ${
            allPriced ? 'yes' : 'no'
          } · any at least three: ${anyBulk ? 'yes' : 'no'}`}
        >
          <ul className="failures">
            <li data-demo-predicate="count_where">
              count_where(quantity &gt; 2) = <strong>{quantityOverTwo}</strong>
            </li>
            <li data-demo-predicate="all">
              all(unit price &gt; 0) = <strong>{allPriced ? 'true' : 'false'}</strong>
            </li>
            <li data-demo-predicate="any">
              any(quantity &gt;= 3) = <strong>{anyBulk ? 'true' : 'false'}</strong>
            </li>
          </ul>
        </DemoSection>

        <DemoSection
          id="branching"
          title="Branching"
          explanation="A section that appears only when the answer calls for it."
          result={`Access section: ${accessNeeded ? 'shown' : 'hidden'}`}
        >
          <div>
            <label className="demo__check">
              <input
                type="checkbox"
                checked={accessNeeded}
                onChange={(event) => {
                  setAccessNeeded(event.target.checked);
                }}
              />
              Site access is needed
            </label>
            {accessNeeded ? (
              <div className="demo__branch" data-demo-branch="">
                <label htmlFor="demo-access-contact">Access contact</label>
                <input id="demo-access-contact" defaultValue="Building manager" />
                <p>This section exists only while the answer is yes.</p>
              </div>
            ) : (
              <p className="demo__hint" data-demo-branch-hidden="">
                The access section is not part of this record.
              </p>
            )}
          </div>
        </DemoSection>

        <DemoSection
          id="decision-table"
          title="Decision table"
          explanation="A lookup chooses a rate from a table rather than a chain of if-statements."
          result={`${rate.label} rate ${String(rate.ratePercent)}% · fee ${formatAmount(fee)}`}
        >
          <div>
            <div className="demo__line">
              <label htmlFor="demo-region">Region</label>
              <select
                id="demo-region"
                value={region}
                onChange={(event) => {
                  const value = event.target.value;
                  const found = RATES.find((entry) => entry.id === value);
                  if (found !== undefined) setRegion(found.id);
                }}
              >
                {RATES.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
            </div>
            <table className="demo-table">
              <caption>Rate by region</caption>
              <thead>
                <tr>
                  <th scope="col">Region</th>
                  <th scope="col">Rate</th>
                </tr>
              </thead>
              <tbody>
                {RATES.map((entry) => (
                  <tr
                    key={entry.id}
                    data-demo-rate={entry.id}
                    {...(entry.id === region ? { 'data-selected': 'true' } : {})}
                  >
                    <th scope="row">{entry.label}</th>
                    <td>{String(entry.ratePercent)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Fee on {formatAmount(lineTotal)}: <strong>{formatAmount(fee)}</strong>
            </p>
          </div>
        </DemoSection>
      </div>
    </section>
  );
}
