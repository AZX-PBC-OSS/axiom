import type { ReactElement } from 'react';
import { useStudioCopy } from './copy.js';
import { Button } from './ui/Button.js';
import { STUDIO_TEMPLATES, STUDIO_TEMPLATE_ISSUES } from './templates.js';
import type { StudioTemplate } from './templates.js';

/**
 * The first-open gallery.
 *
 * A studio that opens on one fixture and leaves the rest in a row of tabs teaches an author the
 * demo, not the tool. This is the product's front door instead: six complete documents, each a
 * form shape rather than a client's workflow, and each opens in the editor with its own rules.
 *
 * The gallery lists what `STUDIO_TEMPLATES` holds and states what it could not: a corpus file
 * that fails to parse or narrow is a named row with its code and path, and an empty build still
 * offers the blank start. It does not synthesise a preview, a count or a description from the
 * document: the title and description are the host's words, and the counts are read from the
 * document the editor will open.
 */
export function TemplateGallery(props: {
  readonly onOpen: (template: StudioTemplate) => void;
  readonly onBlank: () => void;
}): ReactElement {
  const copy = useStudioCopy();
  return (
    <section className="ax-gallery" aria-labelledby="studio-gallery-title" data-gallery="">
      <header className="ax-gallery__head">
        <p className="ax-eyebrow">{copy.workspace.document}</p>
        <h2 id="studio-gallery-title">{copy.templates.start}</h2>
        <p className="ax-lede">{copy.templates.intro}</p>
      </header>
      {STUDIO_TEMPLATES.length === 0 ? (
        <p data-gallery-empty="">{copy.templates.empty}</p>
      ) : (
        <ul className="ax-template-grid">
          {STUDIO_TEMPLATES.map((template) => {
            const card = copy.templates.card[template.id];
            const rules = template.document.rules?.length ?? 0;
            const fields = template.document.fields.length;
            return (
              <li key={template.id}>
                <button
                  type="button"
                  className="ax-template"
                  data-template={template.id}
                  onClick={() => props.onOpen(template)}
                >
                  <span className="ax-template__title">{card.title}</span>
                  <span className="ax-template__description">{card.description}</span>
                  <span className="ax-template__meta">
                    <span>{copy.templates.fieldCount(fields)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{copy.templates.ruleCount(rules)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {STUDIO_TEMPLATE_ISSUES.length === 0 ? null : (
        <div data-gallery-issues="">
          <p>{copy.templates.refusedTitle}</p>
          <ul className="ax-gallery-issues">
            {STUDIO_TEMPLATE_ISSUES.map((issue) => (
              <li key={issue.fixture} data-gallery-issue={issue.fixture}>
                {copy.templates.refusedDetail(issue.fixture, issue.code, issue.path)}
                <details className="ax-advanced" data-developer-surface="">
                  <summary>{copy.workspace.advanced}</summary>
                  <code>{issue.code}</code> <span>{issue.path}</span>
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p>
        <Button data-blank="" onClick={props.onBlank}>
          {copy.templates.startBlank}
        </Button>
      </p>
    </section>
  );
}
