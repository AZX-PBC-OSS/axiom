/**
 * The one authoring error.
 *
 * Starting a document is the boundary where the store cannot answer with a refusal: there is no
 * candidate document yet to carry the path of the offending member. Both constructors — the schema
 * document's and a dataset table's — answer with this error, which names the member and the repair,
 * so a form that reads a value can report it instead of receiving a half-built document.
 *
 * It lives beside the document types rather than in one of them so the two constructors can state
 * it without one importing the other.
 */
export class AuthoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthoringError';
  }
}
