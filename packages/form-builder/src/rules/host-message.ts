/**
 * The key `RuleBuilder` emits while the host owns the rule's message text.
 *
 * A host that stores the sentence a respondent reads in its own state passes `messageValue` and
 * `onMessageChange`, and nothing here writes human text into a draft. The emitted rule still has to
 * state that a message exists, so it carries this placeholder instead of a catalogue key. It is a
 * boundary marker and never a document value: `commandsForRule` drops it and lets the store mint the
 * key from the literal text, so the commands that bridge emits never file a sentence under it.
 *
 * It lives beside the builder it is emitted from and is imported by the bridge that strips it, so
 * the two ends of that contract cannot spell it differently.
 */
export const HOST_MESSAGE_KEY = 'host.message';
