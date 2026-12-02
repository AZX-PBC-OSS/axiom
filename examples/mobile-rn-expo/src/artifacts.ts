import carArtifact from '../../../spec/corpus/business-process/car/artifact.json';
import carPin from '../../../spec/corpus/business-process/car/fixture.json';
import carVector from '../../../spec/corpus/business-process/car/vector.json';
import homeUpgradeArtifact from '../../../spec/corpus/business-process/home-upgrade/artifact.json';
import homeUpgradePin from '../../../spec/corpus/business-process/home-upgrade/fixture.json';
import homeUpgradeVector from '../../../spec/corpus/business-process/home-upgrade/vector.json';
import homeInspectionArtifact from '../../../spec/corpus/business-process/home-inspection/artifact.json';
import homeInspectionDataset from '../../../spec/corpus/business-process/home-inspection/dataset.json';
import homeInspectionPin from '../../../spec/corpus/business-process/home-inspection/fixture.json';
import homeInspectionVector from '../../../spec/corpus/business-process/home-inspection/vector.json';
import requestInfoArtifact from '../../../spec/corpus/business-process/request-info/artifact.json';
import requestInfoPin from '../../../spec/corpus/business-process/request-info/fixture.json';
import requestInfoVector from '../../../spec/corpus/business-process/request-info/vector.json';
import laptopArtifact from '../../../spec/corpus/business-process/laptop/artifact.json';
import laptopDataset from '../../../spec/corpus/business-process/laptop/dataset.json';
import laptopPin from '../../../spec/corpus/business-process/laptop/fixture.json';
import laptopVector from '../../../spec/corpus/business-process/laptop/vector.json';
import schedulingArtifact from '../../../spec/corpus/business-process/scheduling/artifact.json';
import schedulingDataset from '../../../spec/corpus/business-process/scheduling/dataset.json';
import schedulingPin from '../../../spec/corpus/business-process/scheduling/fixture.json';
import schedulingVector from '../../../spec/corpus/business-process/scheduling/vector.json';
import signupArtifact from '../../../spec/corpus/business-process/signup/artifact.json';
import signupPin from '../../../spec/corpus/business-process/signup/fixture.json';
import signupVector from '../../../spec/corpus/business-process/signup/vector.json';
import accessHandoverArtifact from '../../../spec/corpus/business-process/access-handover/artifact.json';
import accessHandoverPin from '../../../spec/corpus/business-process/access-handover/fixture.json';
import accessHandoverVector from '../../../spec/corpus/business-process/access-handover/vector.json';
import barcodeEntryArtifact from '../../../spec/corpus/business-process/barcode-entry/artifact.json';
import barcodeEntryPin from '../../../spec/corpus/business-process/barcode-entry/fixture.json';
import barcodeEntryVector from '../../../spec/corpus/business-process/barcode-entry/vector.json';
import audioNoteArtifact from './fixtures/audio-note.artifact.json';
import audioNotePin from './fixtures/audio-note.fixture.json';
import audioNoteVector from './fixtures/audio-note.vector.json';

/**
 * The committed business-process fixtures this device offers.
 *
 * Each entry names the files one fixture publishes — the CLI-compiled artifact, the digest pin
 * beside it, the vector whose record it starts from, and the compiled dataset documents when the
 * fixture resolves a table. Metro bundles the same committed bytes the browser ships, so the
 * device renders what the Node harness proves.
 */
export interface FixtureSource {
  /** The name the served application offers, which is the fixture directory's own name. */
  readonly name: string;
  /** The committed `artifact.json`. */
  readonly artifact: unknown;
  /** The committed `fixture.json`, whose digest the readiness gate verifies. */
  readonly pin: unknown;
  /** The committed `vector.json`, whose input seeds the form and whose report it is checked against. */
  readonly vector: unknown;
  /** The committed `dataset.json`, absent for a fixture that resolves no table. */
  readonly tables: unknown;
}

/** The sealed corpus the device ships, in the order the client replay states it. */
export const FIXTURES: readonly FixtureSource[] = [
  {
    name: 'signup',
    artifact: signupArtifact,
    pin: signupPin,
    vector: signupVector,
    tables: undefined,
  },
  {
    name: 'scheduling',
    artifact: schedulingArtifact,
    pin: schedulingPin,
    vector: schedulingVector,
    tables: schedulingDataset,
  },
  {
    name: 'home-inspection',
    artifact: homeInspectionArtifact,
    pin: homeInspectionPin,
    vector: homeInspectionVector,
    tables: homeInspectionDataset,
  },
  {
    name: 'request-info',
    artifact: requestInfoArtifact,
    pin: requestInfoPin,
    vector: requestInfoVector,
    tables: undefined,
  },
  {
    name: 'laptop',
    artifact: laptopArtifact,
    pin: laptopPin,
    vector: laptopVector,
    tables: laptopDataset,
  },
  {
    name: 'car',
    artifact: carArtifact,
    pin: carPin,
    vector: carVector,
    tables: undefined,
  },
  {
    name: 'home-upgrade',
    artifact: homeUpgradeArtifact,
    pin: homeUpgradePin,
    vector: homeUpgradeVector,
    tables: undefined,
  },
  {
    name: 'access-handover',
    artifact: accessHandoverArtifact,
    pin: accessHandoverPin,
    vector: accessHandoverVector,
    tables: undefined,
  },
  {
    name: 'barcode-entry',
    artifact: barcodeEntryArtifact,
    pin: barcodeEntryPin,
    vector: barcodeEntryVector,
    tables: undefined,
  },
];

/**
 * The example's own demonstration forms, which are not corpus documents.
 *
 * `audio-note` is the committed pair beside this module (see `src/fixtures/README.md`): a
 * `media_capture` field whose declaration accepts any audio type. It exists so the default screen
 * reaches an audio capture with no host wiring, and it carries no sealed answer because no oracle
 * judge reads it.
 */
const DEMO_FIXTURES: readonly FixtureSource[] = [
  {
    name: 'audio-note',
    artifact: audioNoteArtifact,
    pin: audioNotePin,
    vector: audioNoteVector,
    tables: undefined,
  },
];

/**
 * Everything the device offers: the sealed corpus first, so the screen opens a committed journey,
 * then the demonstration forms that make the capture workflows reachable.
 */
export const SERVED_FIXTURES: readonly FixtureSource[] = [...FIXTURES, ...DEMO_FIXTURES];
