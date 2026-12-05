import type { TrayGroup, TrayItemId } from './tray-items.js';
import type { StudioChromeLocale } from '../studio/chrome-locales.js';

/**
 * The tray's words, per language.
 *
 * A tile has two audiences and one name: the author reading the tray, and the question the tile
 * adds to the document. Both read this table; which language they read it in is the caller's
 * decision, because a tile's chrome follows the page and a minted label follows the document.
 *
 * The record is total over `TrayItemId`, so a tile added to `TRAY_ITEMS` fails typecheck in all
 * four languages until each names it, and no locale can quietly fall back to English.
 */

/** One tile's words: what the button says, and the sentence a hover or focus reads. */
export interface TrayItemWords {
  readonly label: string;
  /** Read on hover and on keyboard focus only, never printed in the 200px column. */
  readonly description: string;
}

/** The tray's whole vocabulary in one language. */
export interface TrayWords {
  readonly groups: Readonly<Record<TrayGroup, string>>;
  readonly items: Readonly<Record<TrayItemId, TrayItemWords>>;
}

const EN: TrayWords = {
  groups: {
    text: 'Text and numbers',
    choices: 'Choices',
    media: 'Media',
    lists: 'Lists',
    layout: 'Layout',
  },
  items: {
    short_text: {
      label: 'Short text',
      description: 'One line — a name, a reference, a postcode.',
    },
    long_text: {
      label: 'Long text',
      description: 'Several lines of writing, for notes or a description.',
    },
    number: { label: 'Number', description: 'Can carry decimals, like 12.5.' },
    whole_number: {
      label: 'Whole number',
      description: 'Whole things only — 3, never 3.5.',
    },
    percentage: {
      label: 'Percentage',
      description: 'Shown with a % sign; 12.5 means 12.5 per cent.',
    },
    money: { label: 'Money', description: 'An amount and the currency it is in.' },
    yes_no: { label: 'Yes / No', description: 'One tick box, or a switch.' },
    date: { label: 'Date', description: 'A day with no time of day.' },
    date_time: { label: 'Date and time', description: 'A day and the moment on it.' },
    time_window: {
      label: 'Time window',
      description: 'A day, a start time and an end time.',
    },
    rating: { label: 'Rating', description: 'A scale you set, such as one to five.' },
    single_choice: {
      label: 'Single choice',
      description: 'You write the options; the answer is one of them.',
    },
    multiple_choice: {
      label: 'Multiple choice',
      description: 'You write the options; the answer can be several.',
    },
    photo: { label: 'Photo', description: 'One image, from the camera or a file.' },
    photos: { label: 'Photos', description: 'Several images, with limits you set.' },
    barcode: {
      label: 'Barcode',
      description: 'A code from a label, scanned or typed by hand.',
    },
    audio_recording: {
      label: 'Audio recording',
      description: 'A recording, from the microphone or a file.',
    },
    list_text: {
      label: 'List of text',
      description: 'A free list of short answers, one per row.',
    },
    table: {
      label: 'Table of rows',
      description: 'A grid with columns you name, one row per record.',
    },
    section: {
      label: 'Section',
      description: 'A titled band that groups the questions beneath it.',
    },
    group: {
      label: 'Group',
      description: 'A band of columns beside each other, with no title of its own.',
    },
    page: { label: 'Page', description: 'A step in a wizard, shown one page at a time.' },
  },
};

const ES: TrayWords = {
  groups: {
    text: 'Texto y números',
    choices: 'Opciones',
    media: 'Archivos',
    lists: 'Listas',
    layout: 'Disposición',
  },
  items: {
    short_text: {
      label: 'Texto corto',
      description: 'Una línea: un nombre, una referencia, un código postal.',
    },
    long_text: {
      label: 'Texto largo',
      description: 'Varias líneas de texto, para notas o una descripción.',
    },
    number: { label: 'Número', description: 'Admite decimales, como 12,5.' },
    whole_number: {
      label: 'Número entero',
      description: 'Solo cosas enteras: 3, nunca 3,5.',
    },
    percentage: {
      label: 'Porcentaje',
      description: 'Se muestra con un signo %; 12,5 significa 12,5 por ciento.',
    },
    money: { label: 'Dinero', description: 'Un importe y la moneda en que está.' },
    yes_no: { label: 'Sí / No', description: 'Una casilla, o un interruptor.' },
    date: { label: 'Fecha', description: 'Un día sin hora.' },
    date_time: { label: 'Fecha y hora', description: 'Un día y el momento en él.' },
    time_window: {
      label: 'Franja horaria',
      description: 'Un día, una hora de inicio y una hora de fin.',
    },
    rating: {
      label: 'Valoración',
      description: 'Una escala que tú fijas, por ejemplo de uno a cinco.',
    },
    single_choice: {
      label: 'Opción única',
      description: 'Tú escribes las opciones; la respuesta es una de ellas.',
    },
    multiple_choice: {
      label: 'Opción múltiple',
      description: 'Tú escribes las opciones; la respuesta puede ser varias.',
    },
    photo: { label: 'Foto', description: 'Una imagen, de la cámara o de un archivo.' },
    photos: { label: 'Fotos', description: 'Varias imágenes, con los límites que fijes.' },
    barcode: {
      label: 'Código de barras',
      description: 'Un código de una etiqueta, escaneado o escrito a mano.',
    },
    audio_recording: {
      label: 'Grabación de audio',
      description: 'Una grabación, del micrófono o de un archivo.',
    },
    list_text: {
      label: 'Lista de texto',
      description: 'Una lista libre de respuestas cortas, una por fila.',
    },
    table: {
      label: 'Tabla de filas',
      description: 'Una cuadrícula con las columnas que nombres, una fila por registro.',
    },
    section: {
      label: 'Sección',
      description: 'Una banda con título que agrupa las preguntas de debajo.',
    },
    group: {
      label: 'Grupo',
      description: 'Una banda de columnas una al lado de otra, sin título propio.',
    },
    page: {
      label: 'Página',
      description: 'Un paso de un asistente, que se muestra de uno en uno.',
    },
  },
};

const PT: TrayWords = {
  groups: {
    text: 'Texto e números',
    choices: 'Opções',
    media: 'Ficheiros',
    lists: 'Listas',
    layout: 'Disposição',
  },
  items: {
    short_text: {
      label: 'Texto curto',
      description: 'Uma linha: um nome, uma referência, um código postal.',
    },
    long_text: {
      label: 'Texto longo',
      description: 'Várias linhas de texto, para notas ou uma descrição.',
    },
    number: { label: 'Número', description: 'Aceita decimais, como 12,5.' },
    whole_number: {
      label: 'Número inteiro',
      description: 'Apenas coisas inteiras: 3, nunca 3,5.',
    },
    percentage: {
      label: 'Percentagem',
      description: 'Mostrado com um sinal %; 12,5 significa 12,5 por cento.',
    },
    money: { label: 'Dinheiro', description: 'Um montante e a moeda em que está.' },
    yes_no: { label: 'Sim / Não', description: 'Uma caixa, ou um interruptor.' },
    date: { label: 'Data', description: 'Um dia sem hora.' },
    date_time: { label: 'Data e hora', description: 'Um dia e o momento nele.' },
    time_window: {
      label: 'Janela horária',
      description: 'Um dia, uma hora de início e uma hora de fim.',
    },
    rating: { label: 'Avaliação', description: 'Uma escala que defines, como de um a cinco.' },
    single_choice: {
      label: 'Escolha única',
      description: 'Escreves as opções; a resposta é uma delas.',
    },
    multiple_choice: {
      label: 'Escolha múltipla',
      description: 'Escreves as opções; a resposta pode ser várias.',
    },
    photo: { label: 'Fotografia', description: 'Uma imagem, da câmara ou de um ficheiro.' },
    photos: { label: 'Fotografias', description: 'Várias imagens, com os limites que definires.' },
    barcode: {
      label: 'Código de barras',
      description: 'Um código de uma etiqueta, lido ou escrito à mão.',
    },
    audio_recording: {
      label: 'Gravação de áudio',
      description: 'Uma gravação, do microfone ou de um ficheiro.',
    },
    list_text: {
      label: 'Lista de texto',
      description: 'Uma lista livre de respostas curtas, uma por linha.',
    },
    table: {
      label: 'Tabela de linhas',
      description: 'Uma grelha com as colunas que nomeares, uma linha por registo.',
    },
    section: {
      label: 'Secção',
      description: 'Uma faixa com título que agrupa as perguntas por baixo.',
    },
    group: {
      label: 'Grupo',
      description: 'Uma faixa de colunas lado a lado, sem título próprio.',
    },
    page: { label: 'Página', description: 'Um passo de um assistente, mostrado de cada vez.' },
  },
};

const FR: TrayWords = {
  groups: {
    text: 'Texte et nombres',
    choices: 'Choix',
    media: 'Fichiers',
    lists: 'Listes',
    layout: 'Mise en page',
  },
  items: {
    short_text: {
      label: 'Texte court',
      description: 'Une ligne : un nom, une référence, un code postal.',
    },
    long_text: {
      label: 'Texte long',
      description: 'Plusieurs lignes de texte, pour des notes ou une description.',
    },
    number: { label: 'Nombre', description: 'Accepte les décimales, comme 12,5.' },
    whole_number: {
      label: 'Nombre entier',
      description: 'Des choses entières seulement : 3, jamais 3,5.',
    },
    percentage: {
      label: 'Pourcentage',
      description: 'Affiché avec un signe % ; 12,5 signifie 12,5 pour cent.',
    },
    money: { label: 'Montant', description: 'Un montant et sa devise.' },
    yes_no: { label: 'Oui / Non', description: 'Une case à cocher, ou un interrupteur.' },
    date: { label: 'Date', description: 'Un jour sans heure.' },
    date_time: { label: 'Date et heure', description: 'Un jour et le moment dans ce jour.' },
    time_window: {
      label: 'Plage horaire',
      description: 'Un jour, une heure de début et une heure de fin.',
    },
    rating: { label: 'Note', description: 'Une échelle que vous fixez, par exemple de un à cinq.' },
    single_choice: {
      label: 'Choix unique',
      description: 'Vous écrivez les choix ; la réponse en est un.',
    },
    multiple_choice: {
      label: 'Choix multiple',
      description: 'Vous écrivez les choix ; la réponse peut en être plusieurs.',
    },
    photo: { label: 'Photo', description: 'Une image, prise avec la caméra ou dans un fichier.' },
    photos: { label: 'Photos', description: 'Plusieurs images, avec les limites que vous fixez.' },
    barcode: {
      label: 'Code-barres',
      description: 'Un code d’une étiquette, scanné ou saisi à la main.',
    },
    audio_recording: {
      label: 'Enregistrement audio',
      description: 'Un enregistrement, pris avec le micro ou dans un fichier.',
    },
    list_text: {
      label: 'Liste de texte',
      description: 'Une liste libre de réponses courtes, une par ligne.',
    },
    table: {
      label: 'Tableau de lignes',
      description: 'Une grille avec les colonnes que vous nommez, une ligne par enregistrement.',
    },
    section: {
      label: 'Section',
      description: 'Une bande avec un titre qui regroupe les questions en dessous.',
    },
    group: {
      label: 'Groupe',
      description: 'Une bande de colonnes côte à côte, sans titre propre.',
    },
    page: {
      label: 'Page',
      description: 'Une étape d’un assistant, affichée une page à la fois.',
    },
  },
};

/** The tray's words in each language the chrome carries. */
export const TRAY_COPY: Readonly<Record<StudioChromeLocale, TrayWords>> = {
  en: EN,
  es: ES,
  pt: PT,
  fr: FR,
};
