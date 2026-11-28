import { readArtifact } from '@azx-pbc/example-shared/fixtures';
import { FIXTURES } from '@azx-pbc/example-shared/fixtures';
import type { ReactElement } from 'react';
import { AppBar, AppFooter, STUDIO_URL } from './app-bar';
import type { FormWidth } from './app-bar';
import { chromeFor } from './host-copy';
import { coverageOf, groupOf, JOB_GROUPS, jobOf, jobRankOf, showcaseOf } from './showcase';
import type { FixtureCoverage } from './showcase';
import type { Theme } from './theme';

/**
 * The landing page: a short way in, then the forms grouped by the job someone is doing.
 *
 * The title, purpose and one thing to try are written by hand; the capability chips are read
 * from the compiled artifact at run time, so a card cannot claim a capability the document does
 * not contain.
 */

/** The three entry points a card offers. */
export type LandingAction = 'form' | 'schema' | 'report';

interface LandingEntry {
  readonly name: string;
  readonly title: string;
  readonly summary: string;
  readonly tryThis: string;
  readonly coverage: FixtureCoverage | undefined;
  readonly problem: string | undefined;
}

function entries(): readonly LandingEntry[] {
  return FIXTURES.map((source) => {
    const showcase = showcaseOf(source.name);
    try {
      const artifact = readArtifact(source.artifact, `${source.name}/artifact.json`);
      return {
        name: source.name,
        title: showcase.title,
        summary: showcase.summary,
        tryThis: showcase.tryThis,
        coverage: coverageOf(artifact),
        problem: undefined,
      };
    } catch (error) {
      return {
        name: source.name,
        title: showcase.title,
        summary: showcase.summary,
        tryThis: showcase.tryThis,
        coverage: undefined,
        problem:
          error instanceof Error ? error.message : 'this build cannot read the fixture artifact',
      };
    }
  });
}

function actionLabel(action: LandingAction, title: string): string {
  switch (action) {
    case 'form':
      return `Open the ${title} form`;
    case 'schema':
      return `Inspect the ${title} schema`;
    case 'report':
      return `View the ${title} report`;
  }
}

export function Landing({
  onOpen,
  theme,
  onTheme,
  width,
  onWidth,
}: {
  readonly onOpen: (name: string, action: LandingAction) => void;
  readonly theme: Theme;
  readonly onTheme: (theme: Theme) => void;
  readonly width: FormWidth;
  readonly onWidth: (width: FormWidth) => void;
}): ReactElement {
  const list = entries();
  const chrome = chromeFor(undefined);
  return (
    <>
      <AppBar
        title={undefined}
        width={width}
        onWidth={onWidth}
        theme={theme}
        onTheme={onTheme}
        studioHref={STUDIO_URL}
        columns={undefined}
        chrome={chrome}
        locale={undefined}
      />
      <main className="landing" id="main-content" tabIndex={-1}>
        <header className="landing__header">
          <div className="landing__intro">
            <p className="eyebrow">Axiom example</p>
            <h1>Business process forms</h1>
            <p className="lede">
              {list.length} working forms, each compiled from one document and evaluated by the same
              runtime.
            </p>
          </div>
        </header>

        <section className="start" aria-labelledby="start-title" data-start-here="">
          <h2 id="start-title">Start here</h2>
          <p>
            A form here is a document that compiles into rules, validates as you type, evaluates
            offline and publishes a sealed report.
          </p>
          <ol className="start__steps">
            <li>
              <strong>Build a form in Studio.</strong> Write a schema, compile it, and the corpus
              lists it here beside the others.
            </li>
            <li>
              <strong>Open an assessment and fail a check.</strong> Clear a required answer and
              watch the page’s readiness and the submit control change.
              <button
                type="button"
                className="start__action"
                onClick={() => {
                  onOpen('home-inspection', 'form');
                }}
              >
                Open the site inspection form
              </button>
            </li>
            <li>
              <strong>Submit and read the report.</strong> The server seals the record; the Report
              tab shows the verdict, the gates and the hash.
              <button
                type="button"
                className="start__action"
                onClick={() => {
                  onOpen('signup', 'form');
                }}
              >
                Open a form to submit
              </button>
            </li>
          </ol>
        </section>

        {JOB_GROUPS.map((group) => {
          const groupEntries = list
            .filter((entry) => jobOf(entry.name) === group.id)
            .sort(
              (left, right) =>
                jobRankOf(group.id, left.name) - jobRankOf(group.id, right.name) ||
                left.title.localeCompare(right.title),
            );
          return (
            <section
              key={group.id}
              className="job"
              data-job-group={group.id}
              aria-labelledby={`job-${group.id}`}
            >
              <header className="job__header">
                <h2 id={`job-${group.id}`}>{group.title}</h2>
                <p>{group.description}</p>
              </header>
              {groupEntries.length === 0 ? (
                <p className="empty" data-empty-job={group.id}>
                  No committed form does this job yet.
                </p>
              ) : (
                <ul className="cards">
                  {groupEntries.map((entry) => {
                    const chips = entry.coverage?.capabilities ?? [];
                    const shownChips = chips.slice(0, 3);
                    const moreChips = chips.slice(3);
                    return (
                      <li key={entry.name}>
                        <article className="card" data-fixture-card={entry.name}>
                          <header className="card__header">
                            <h3>{entry.title}</h3>
                          </header>
                          <p>{entry.summary}</p>
                          <p className="card__try" data-card-try={entry.name}>
                            <strong>Try:</strong> {entry.tryThis}
                          </p>
                          {entry.problem === undefined ? null : (
                            <p className="notice notice--danger">
                              This build cannot read the artifact: {entry.problem}
                            </p>
                          )}
                          {shownChips.length === 0 ? null : (
                            <ul className="chips" aria-label="Capabilities">
                              {shownChips.map((capability) => (
                                <li
                                  key={capability.id}
                                  className="chip"
                                  data-capability={capability.id}
                                >
                                  {groupOf(capability.id).title}
                                </li>
                              ))}
                            </ul>
                          )}
                          {moreChips.length === 0 ? null : (
                            <details className="card__more">
                              <summary>{`More capabilities (${String(moreChips.length)})`}</summary>
                              <ul className="chips" aria-label="More capabilities">
                                {moreChips.map((capability) => (
                                  <li
                                    key={capability.id}
                                    className="chip"
                                    data-capability={capability.id}
                                  >
                                    {groupOf(capability.id).title}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                          <div className="card__actions">
                            {(['form', 'schema', 'report'] as const).map((action) => (
                              <button
                                key={action}
                                type="button"
                                data-fixture-open={action === 'form' ? entry.name : undefined}
                                data-fixture-action={action}
                                aria-label={actionLabel(action, entry.title)}
                                onClick={() => {
                                  onOpen(entry.name, action);
                                }}
                              >
                                {action === 'form'
                                  ? 'Open form'
                                  : action === 'schema'
                                    ? 'Inspect'
                                    : 'View report'}
                              </button>
                            ))}
                          </div>
                        </article>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </main>
      <AppFooter />
    </>
  );
}
