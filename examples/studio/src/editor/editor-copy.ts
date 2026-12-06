import type { LayoutKind } from '@azx-pbc/axiom-builder';
import type { TableColumnType } from './table-columns.js';
import type { StudioChromeLocale } from '../studio/chrome-locales.js';
import { counted } from '../studio/count.js';

/**
 * The editor's own words: the questions page, the canvas and the table sheet.
 *
 * These name things the author is building rather than sentences in their form, so they follow the
 * page's language. The words a tile or a sheet *writes into a document* are a different question
 * with a different answer, and live in `copy.ts`'s `generated` block.
 */

/** What one field declaration's shape is called on a chip or a read-only row. */
export interface FieldTypeWords {
  readonly table: (columns: number) => string;
  readonly list: string;
  readonly photos: string;
  readonly audio: string;
  readonly multipleChoice: string;
  readonly ranking: string;
  readonly shortText: string;
  readonly longText: string;
  readonly email: string;
  readonly phone: string;
  readonly link: string;
  readonly password: string;
  readonly barcode: string;
  readonly choice: string;
  readonly yesNo: string;
  readonly tickBox: string;
  readonly rating: string;
  readonly scale: string;
  readonly percentage: string;
  readonly slider: string;
  readonly wholeNumber: string;
  readonly number: string;
  readonly money: string;
  readonly quantity: string;
  readonly duration: string;
  readonly address: string;
  readonly map: string;
  readonly date: string;
  readonly dateTime: string;
  readonly time: string;
  readonly photo: string;
  readonly signature: string;
  readonly timeWindow: string;
  readonly record: string;
}

/** The canvas: one row per thing, its type chip, its count and its actions. */
export interface CanvasWords {
  /** The accessible name of the list the rows are drawn in. */
  readonly structure: string;
  readonly collapse: (name: string) => string;
  readonly expand: (name: string) => string;
  readonly childCount: (count: number) => string;
  readonly actionsFor: (name: string) => string;
  readonly dragToMove: string;
  /** The name of each container and leaf kind, as a row's chip states it. */
  readonly blocks: Readonly<Record<LayoutKind | 'unknown', string>>;
  readonly group: (columns: number) => string;
  readonly pages: (count: number) => string;
  readonly moveTo: string;
  readonly topLevel: string;
  readonly duplicate: string;
  readonly remove: string;
  /** The tray's heading for a row that lands inside a container. */
  readonly into: (name: string) => string;
  /** The tray's heading for a row that lands after a leaf. */
  readonly after: (name: string) => string;
  readonly fieldTypes: FieldTypeWords;
}

/** The table sheet and the rail's column editor: a table's words and its column types. */
export interface TableWords {
  readonly legend: string;
  readonly hint: string;
  readonly columnName: (index: number) => string;
  readonly columnType: (index: number) => string;
  readonly moveUp: (index: number) => string;
  readonly moveDown: (index: number) => string;
  readonly remove: (index: number) => string;
  readonly add: string;
  readonly title: string;
  readonly description: string;
  readonly confirm: string;
  readonly name: string;
  readonly note: string;
  readonly columnTypes: Readonly<Record<TableColumnType, string>>;
}

/** The editor's whole vocabulary in one language. */
export interface EditorWords {
  readonly addQuestionBeforePage: string;
  readonly addQuestionBeforeContainer: string;
  readonly addPageBeforeQuestion: string;
  readonly changeNotSupported: string;
  readonly addStructure: string;
  readonly addQuestionTo: (container: string) => string;
  readonly emptyCanvasTitle: string;
  readonly emptyCanvasDescription: string;
  readonly trayTitle: string;
  readonly canvas: CanvasWords;
  readonly table: TableWords;
}

const EN: EditorWords = {
  addQuestionBeforePage:
    'Add a question first: a form with no questions cannot be built, so a page has nothing to hold yet.',
  addQuestionBeforeContainer:
    'Add a question first: a form with no questions cannot be built, so a container has nothing to hold yet.',
  addPageBeforeQuestion:
    'Add a page first: a wizard holds only pages, so there is nowhere to put a question yet.',
  changeNotSupported: 'That change is not one this page can make.',
  addStructure: 'Add structure',
  addQuestionTo: (container) => `Add question to ${container}`,
  emptyCanvasTitle: 'No questions yet',
  emptyCanvasDescription: 'Add a question from the tray, or drop a section here to start a group.',
  trayTitle: 'Add a question',
  canvas: {
    structure: 'Form structure',
    collapse: (name) => `Collapse ${name}`,
    expand: (name) => `Expand ${name}`,
    childCount: (count) => `${String(count)} inside this group`,
    actionsFor: (name) => `Actions for ${name}`,
    dragToMove: 'Drag to move',
    blocks: {
      section: 'Section',
      group: 'Group',
      wizard: 'Wizard',
      step: 'Page',
      field: 'Question',
      heading: 'Heading',
      callout: 'Callout',
      divider: 'Divider',
      sop_block: 'SOP',
      summary_card: 'Summary',
      unknown: 'Block',
    },
    group: (columns) => `Group · ${counted('en', columns, '{count} column', '{count} columns')}`,
    pages: (count) => `Pages · ${String(count)}`,
    moveTo: 'Move to',
    topLevel: 'Top level',
    duplicate: 'Duplicate',
    remove: 'Remove',
    into: (name) => `into ${name}`,
    after: (name) => `after ${name}`,
    fieldTypes: {
      table: (columns) => `Table · ${counted('en', columns, '{count} column', '{count} columns')}`,
      list: 'List',
      photos: 'Photos',
      audio: 'Audio',
      multipleChoice: 'Multiple choice',
      ranking: 'Ranking',
      shortText: 'Short text',
      longText: 'Long text',
      email: 'Email',
      phone: 'Phone',
      link: 'Link',
      password: 'Password',
      barcode: 'Barcode',
      choice: 'Choice',
      yesNo: 'Yes / No',
      tickBox: 'Tick box',
      rating: 'Rating',
      scale: 'Scale',
      percentage: 'Percentage',
      slider: 'Slider',
      wholeNumber: 'Whole number',
      number: 'Number',
      money: 'Money',
      quantity: 'Quantity',
      duration: 'Duration',
      address: 'Address',
      map: 'Map',
      date: 'Date',
      dateTime: 'Date and time',
      time: 'Time',
      photo: 'Photo',
      signature: 'Signature',
      timeWindow: 'Time window',
      record: 'Record',
    },
  },
  table: {
    legend: 'Columns',
    hint: 'One row of the table holds one value for each column. At least one column is required.',
    columnName: (index) => `Column ${String(index)} name`,
    columnType: (index) => `Column ${String(index)} type`,
    moveUp: (index) => `Move column ${String(index)} up`,
    moveDown: (index) => `Move column ${String(index)} down`,
    remove: (index) => `Remove column ${String(index)}`,
    add: 'Add column',
    title: 'Add a table of rows',
    description:
      'Name the table and the columns one row holds. You can change the columns afterwards.',
    confirm: 'Add table',
    name: 'Table name',
    note: 'Every row holds one value per column. A computed column or total is added from the Checks page.',
    columnTypes: {
      text: 'Text',
      number: 'Number',
      money: 'Money',
      date: 'Date',
      boolean: 'Yes / No',
    },
  },
};

const ES: EditorWords = {
  addQuestionBeforePage:
    'Añade primero una pregunta: un formulario sin preguntas no se puede construir, así que una página aún no tendría nada que mostrar.',
  addQuestionBeforeContainer:
    'Añade primero una pregunta: un formulario sin preguntas no se puede construir, así que un contenedor aún no tendría nada que guardar.',
  addPageBeforeQuestion:
    'Añade primero una página: un asistente solo contiene páginas, así que todavía no hay dónde poner una pregunta.',
  changeNotSupported: 'Ese cambio no se puede hacer desde esta página.',
  addStructure: 'Añadir estructura',
  addQuestionTo: (container) => `Añadir pregunta a ${container}`,
  emptyCanvasTitle: 'Aún no hay preguntas',
  emptyCanvasDescription:
    'Añade una pregunta desde la bandeja o suelta una sección aquí para iniciar un grupo.',
  trayTitle: 'Añadir una pregunta',
  canvas: {
    structure: 'Estructura del formulario',
    collapse: (name) => `Contraer ${name}`,
    expand: (name) => `Desplegar ${name}`,
    childCount: (count) => `${String(count)} dentro de este grupo`,
    actionsFor: (name) => `Acciones para ${name}`,
    dragToMove: 'Arrastra para mover',
    blocks: {
      section: 'Sección',
      group: 'Grupo',
      wizard: 'Asistente',
      step: 'Página',
      field: 'Pregunta',
      heading: 'Encabezado',
      callout: 'Aviso',
      divider: 'Separador',
      sop_block: 'Procedimiento',
      summary_card: 'Resumen',
      unknown: 'Bloque',
    },
    group: (columns) => `Grupo · ${counted('es', columns, '{count} columna', '{count} columnas')}`,
    pages: (count) => `Páginas · ${String(count)}`,
    moveTo: 'Mover a',
    topLevel: 'Nivel superior',
    duplicate: 'Duplicar',
    remove: 'Eliminar',
    into: (name) => `dentro de ${name}`,
    after: (name) => `después de ${name}`,
    fieldTypes: {
      table: (columns) =>
        `Tabla · ${counted('es', columns, '{count} columna', '{count} columnas')}`,
      list: 'Lista',
      photos: 'Fotos',
      audio: 'Audio',
      multipleChoice: 'Opción múltiple',
      ranking: 'Clasificación',
      shortText: 'Texto corto',
      longText: 'Texto largo',
      email: 'Correo electrónico',
      phone: 'Teléfono',
      link: 'Enlace',
      password: 'Contraseña',
      barcode: 'Código de barras',
      choice: 'Opción',
      yesNo: 'Sí / No',
      tickBox: 'Casilla',
      rating: 'Valoración',
      scale: 'Escala',
      percentage: 'Porcentaje',
      slider: 'Control deslizante',
      wholeNumber: 'Número entero',
      number: 'Número',
      money: 'Dinero',
      quantity: 'Cantidad',
      duration: 'Duración',
      address: 'Dirección',
      map: 'Mapa',
      date: 'Fecha',
      dateTime: 'Fecha y hora',
      time: 'Hora',
      photo: 'Foto',
      signature: 'Firma',
      timeWindow: 'Franja horaria',
      record: 'Registro',
    },
  },
  table: {
    legend: 'Columnas',
    hint: 'Cada fila de la tabla guarda un valor por columna. Hace falta al menos una columna.',
    columnName: (index) => `Nombre de la columna ${String(index)}`,
    columnType: (index) => `Tipo de la columna ${String(index)}`,
    moveUp: (index) => `Subir la columna ${String(index)}`,
    moveDown: (index) => `Bajar la columna ${String(index)}`,
    remove: (index) => `Eliminar la columna ${String(index)}`,
    add: 'Añadir columna',
    title: 'Añadir una tabla de filas',
    description:
      'Nombra la tabla y las columnas que guarda cada fila. Puedes cambiar las columnas después.',
    confirm: 'Añadir tabla',
    name: 'Nombre de la tabla',
    note: 'Cada fila guarda un valor por columna. Una columna calculada o un total se añade desde la página Comprobaciones.',
    columnTypes: {
      text: 'Texto',
      number: 'Número',
      money: 'Dinero',
      date: 'Fecha',
      boolean: 'Sí / No',
    },
  },
};

const PT: EditorWords = {
  addQuestionBeforePage:
    'Adiciona primeiro uma pergunta: um formulário sem perguntas não pode ser construído, por isso uma página ainda não teria nada para conter.',
  addQuestionBeforeContainer:
    'Adiciona primeiro uma pergunta: um formulário sem perguntas não pode ser construído, por isso um contentor ainda não teria nada para conter.',
  addPageBeforeQuestion:
    'Adiciona primeiro uma página: um assistente contém apenas páginas, por isso ainda não há onde colocar uma pergunta.',
  changeNotSupported: 'Essa alteração não pode ser feita nesta página.',
  addStructure: 'Adicionar estrutura',
  addQuestionTo: (container) => `Adicionar pergunta a ${container}`,
  emptyCanvasTitle: 'Ainda não há perguntas',
  emptyCanvasDescription:
    'Adiciona uma pergunta a partir do painel ou larga uma secção aqui para começar um grupo.',
  trayTitle: 'Adicionar uma pergunta',
  canvas: {
    structure: 'Estrutura do formulário',
    collapse: (name) => `Recolher ${name}`,
    expand: (name) => `Expandir ${name}`,
    childCount: (count) => `${String(count)} dentro deste grupo`,
    actionsFor: (name) => `Ações para ${name}`,
    dragToMove: 'Arrasta para mover',
    blocks: {
      section: 'Secção',
      group: 'Grupo',
      wizard: 'Assistente',
      step: 'Página',
      field: 'Pergunta',
      heading: 'Título',
      callout: 'Aviso',
      divider: 'Separador',
      sop_block: 'Procedimento',
      summary_card: 'Resumo',
      unknown: 'Bloco',
    },
    group: (columns) => `Grupo · ${counted('pt', columns, '{count} coluna', '{count} colunas')}`,
    pages: (count) => `Páginas · ${String(count)}`,
    moveTo: 'Mover para',
    topLevel: 'Nível superior',
    duplicate: 'Duplicar',
    remove: 'Remover',
    into: (name) => `dentro de ${name}`,
    after: (name) => `depois de ${name}`,
    fieldTypes: {
      table: (columns) => `Tabela · ${counted('pt', columns, '{count} coluna', '{count} colunas')}`,
      list: 'Lista',
      photos: 'Fotografias',
      audio: 'Áudio',
      multipleChoice: 'Escolha múltipla',
      ranking: 'Classificação',
      shortText: 'Texto curto',
      longText: 'Texto longo',
      email: 'E-mail',
      phone: 'Telefone',
      link: 'Ligação',
      password: 'Palavra-passe',
      barcode: 'Código de barras',
      choice: 'Escolha',
      yesNo: 'Sim / Não',
      tickBox: 'Caixa',
      rating: 'Avaliação',
      scale: 'Escala',
      percentage: 'Percentagem',
      slider: 'Controlo deslizante',
      wholeNumber: 'Número inteiro',
      number: 'Número',
      money: 'Dinheiro',
      quantity: 'Quantidade',
      duration: 'Duração',
      address: 'Endereço',
      map: 'Mapa',
      date: 'Data',
      dateTime: 'Data e hora',
      time: 'Hora',
      photo: 'Fotografia',
      signature: 'Assinatura',
      timeWindow: 'Janela horária',
      record: 'Registo',
    },
  },
  table: {
    legend: 'Colunas',
    hint: 'Cada linha da tabela guarda um valor por coluna. É precisa pelo menos uma coluna.',
    columnName: (index) => `Nome da coluna ${String(index)}`,
    columnType: (index) => `Tipo da coluna ${String(index)}`,
    moveUp: (index) => `Mover a coluna ${String(index)} para cima`,
    moveDown: (index) => `Mover a coluna ${String(index)} para baixo`,
    remove: (index) => `Remover a coluna ${String(index)}`,
    add: 'Adicionar coluna',
    title: 'Adicionar uma tabela de linhas',
    description:
      'Dá um nome à tabela e às colunas que cada linha guarda. Podes alterar as colunas depois.',
    confirm: 'Adicionar tabela',
    name: 'Nome da tabela',
    note: 'Cada linha guarda um valor por coluna. Uma coluna calculada ou um total é adicionado a partir da página Verificações.',
    columnTypes: {
      text: 'Texto',
      number: 'Número',
      money: 'Dinheiro',
      date: 'Data',
      boolean: 'Sim / Não',
    },
  },
};

const FR: EditorWords = {
  addQuestionBeforePage:
    'Ajoutez d’abord une question : un formulaire sans question ne peut pas être construit, donc une page n’a encore rien à contenir.',
  addQuestionBeforeContainer:
    'Ajoutez d’abord une question : un formulaire sans question ne peut pas être construit, donc un conteneur n’a encore rien à contenir.',
  addPageBeforeQuestion:
    'Ajoutez d’abord une page : un assistant ne contient que des pages, il n’y a donc encore nulle part où placer une question.',
  changeNotSupported: 'Cette modification ne peut pas être faite sur cette page.',
  addStructure: 'Ajouter une structure',
  addQuestionTo: (container) => `Ajouter une question dans ${container}`,
  emptyCanvasTitle: 'Aucune question pour le moment',
  emptyCanvasDescription:
    'Ajoutez une question depuis la palette ou déposez une section ici pour commencer un groupe.',
  trayTitle: 'Ajouter une question',
  canvas: {
    structure: 'Structure du formulaire',
    collapse: (name) => `Réduire ${name}`,
    expand: (name) => `Développer ${name}`,
    childCount: (count) => `${String(count)} dans ce groupe`,
    actionsFor: (name) => `Actions pour ${name}`,
    dragToMove: 'Faites glisser pour déplacer',
    blocks: {
      section: 'Section',
      group: 'Groupe',
      wizard: 'Assistant',
      step: 'Page',
      field: 'Question',
      heading: 'Titre',
      callout: 'Encadré',
      divider: 'Séparateur',
      sop_block: 'Procédure',
      summary_card: 'Résumé',
      unknown: 'Bloc',
    },
    group: (columns) => `Groupe · ${counted('fr', columns, '{count} colonne', '{count} colonnes')}`,
    pages: (count) => `Pages · ${String(count)}`,
    moveTo: 'Déplacer vers',
    topLevel: 'Niveau supérieur',
    duplicate: 'Dupliquer',
    remove: 'Supprimer',
    into: (name) => `dans ${name}`,
    after: (name) => `après ${name}`,
    fieldTypes: {
      table: (columns) =>
        `Tableau · ${counted('fr', columns, '{count} colonne', '{count} colonnes')}`,
      list: 'Liste',
      photos: 'Photos',
      audio: 'Audio',
      multipleChoice: 'Choix multiple',
      ranking: 'Classement',
      shortText: 'Texte court',
      longText: 'Texte long',
      email: 'E-mail',
      phone: 'Téléphone',
      link: 'Lien',
      password: 'Mot de passe',
      barcode: 'Code-barres',
      choice: 'Choix',
      yesNo: 'Oui / Non',
      tickBox: 'Case à cocher',
      rating: 'Note',
      scale: 'Échelle',
      percentage: 'Pourcentage',
      slider: 'Curseur',
      wholeNumber: 'Nombre entier',
      number: 'Nombre',
      money: 'Montant',
      quantity: 'Quantité',
      duration: 'Durée',
      address: 'Adresse',
      map: 'Carte',
      date: 'Date',
      dateTime: 'Date et heure',
      time: 'Heure',
      photo: 'Photo',
      signature: 'Signature',
      timeWindow: 'Plage horaire',
      record: 'Enregistrement',
    },
  },
  table: {
    legend: 'Colonnes',
    hint: 'Chaque ligne du tableau contient une valeur par colonne. Une colonne au moins est nécessaire.',
    columnName: (index) => `Nom de la colonne ${String(index)}`,
    columnType: (index) => `Type de la colonne ${String(index)}`,
    moveUp: (index) => `Déplacer la colonne ${String(index)} vers le haut`,
    moveDown: (index) => `Déplacer la colonne ${String(index)} vers le bas`,
    remove: (index) => `Supprimer la colonne ${String(index)}`,
    add: 'Ajouter une colonne',
    title: 'Ajouter un tableau de lignes',
    description:
      'Nommez le tableau et les colonnes que chaque ligne contient. Vous pouvez modifier les colonnes ensuite.',
    confirm: 'Ajouter le tableau',
    name: 'Nom du tableau',
    note: 'Chaque ligne contient une valeur par colonne. Une colonne calculée ou un total s’ajoute depuis la page Vérifications.',
    columnTypes: {
      text: 'Texte',
      number: 'Nombre',
      money: 'Montant',
      date: 'Date',
      boolean: 'Oui / Non',
    },
  },
};

/** The editor's words in each language the chrome carries. */
export const EDITOR_COPY: Readonly<Record<StudioChromeLocale, EditorWords>> = {
  en: EN,
  es: ES,
  pt: PT,
  fr: FR,
};
