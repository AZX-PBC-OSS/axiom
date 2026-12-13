/**
 * The words a capture panel says, in one catalogue per shipped locale.
 *
 * The package's `FormCopy` is the renderer's catalogue and is resolved through the form's locale;
 * a capture panel is host scaffolding around that tree, so it carries its own sentences for the
 * same nine locales and falls back to English the way `FormCopy` does. Every member is a whole
 * sentence or a button label in its own language: no member builds one from an article, a noun
 * table and a capitalisation step, because those rules belong to a language rather than to an
 * interface. A host with its own voice replaces any member and inherits the rest.
 */
import { FORM_COPY_LOCALES, shippedLocale } from '../copy/core.js';
import type { FormCopyLocale } from '../copy/core.js';
import { mediaTypeNameIn, mediaTypePluralIn, mediaTypeSeparatorIn } from '../format/media-type.js';
import { mergeDefined } from '../merge-defined.js';
import type { PartialUndefined } from '../merge-defined.js';
import type { CaptureDevice } from './permissions.js';
import type { CaptureMediaKind } from './media-kind.js';

/** The sentences and labels a media or signature panel paints. */
export interface CaptureMessages {
  readonly mediaTitle: (kind: CaptureMediaKind, name: string) => string;
  readonly mediaIntro: (kind: CaptureMediaKind, name: string) => string;
  readonly required: string;
  /** The punctuated required marker shown beside the field name inside the panel's legend. */
  readonly requiredMarker: string;
  readonly cancel: string;
  readonly startLive: (kind: CaptureMediaKind) => string;
  readonly stopLive: (kind: CaptureMediaKind) => string;
  readonly takePhoto: string;
  readonly switchCamera: string;
  readonly startRecording: string;
  readonly stopRecording: string;
  readonly chooseFile: (kind: CaptureMediaKind) => string;
  readonly permissionExplanation: (
    device: CaptureDevice,
    kind: CaptureMediaKind,
    name: string,
  ) => string;
  readonly permissionDenied: (device: CaptureDevice, kind?: CaptureMediaKind) => string;
  readonly permissionDismissed: (device: CaptureDevice, kind?: CaptureMediaKind) => string;
  readonly deviceMissing: (device: CaptureDevice, kind?: CaptureMediaKind) => string;
  readonly deviceBusy: (device: CaptureDevice, kind?: CaptureMediaKind) => string;
  readonly insecure: string;
  readonly unsupportedRecorder: (kind: CaptureMediaKind) => string;
  /** The permission request failed for a cause the browser did not name. */
  readonly deviceFailed: string;
  /** The recorder stopped after it had started. */
  readonly recorderStopped: string;
  /** The browser refused to start the recorder. */
  readonly recorderFailedToStart: string;
  /** A photo was asked for before the camera produced a frame. */
  readonly cameraNotReady: string;
  /** The browser could not draw the camera frame into an image. */
  readonly imageNotDrawn: string;
  /** A capture produced no bytes. */
  readonly emptyCapture: string;
  readonly askAgain: string;
  readonly recordingState: (elapsed: string) => string;
  readonly recordedState: (elapsed: string) => string;
  readonly recordingStarted: string;
  readonly recordingStopped: (elapsed: string) => string;
  readonly applyCapture: (kind: CaptureMediaKind) => string;
  readonly retake: (kind: CaptureMediaKind) => string;
  readonly saving: string;
  /** The file was stored; the stored line is painted beside it rather than inside the sentence. */
  readonly stored: () => string;
  readonly openPreview: (kind: CaptureMediaKind) => string;
  /** The accessible name of the audio or video review player, distinct from `openPreview`. */
  readonly mediaPlayerLabel: (kind: CaptureMediaKind) => string;
  /** The accessible name of a live camera preview. */
  readonly livePreview: (kind: CaptureMediaKind) => string;
  readonly fileTypeRefused: (name: string, mediaType: string, accept: readonly string[]) => string;
  readonly fileTooLarge: (name: string, size: string, limit: string) => string;
  readonly fileTooSmall: (name: string, size: string, limit: string) => string;
  readonly fileUnreadable: (name: string) => string;
  /** The host did not store the file; the reason it stated is painted apart from this sentence. */
  readonly storeFailed: () => string;
  readonly signatureTitle: string;
  readonly signatureIntro: (name: string) => string;
  readonly signatureModeLegend: string;
  readonly signatureModeDraw: string;
  readonly signatureModeType: string;
  readonly signatureModeUpload: string;
  readonly signatureDrawHelp: string;
  readonly signatureTypedLabel: string;
  readonly signatureTypedPlaceholder: string;
  readonly signatureUploadLabel: string;
  readonly signatureClear: string;
  readonly signatureUndo: string;
  readonly signatureUse: string;
  readonly signatureEmpty: string;
  readonly signatureDrawn: string;
  readonly signatureStrokeTooShort: string;
  readonly signatureTypedRequired: string;
  readonly signatureImageRequired: string;
  readonly signatureCanvasUnavailable: string;
  readonly signatureSaving: string;
  readonly signatureStored: string;
  readonly signatureStoreFailed: () => string;
  readonly signatureUploadRefused: () => string;
  readonly signatureNotAnImage: (name: string) => string;
  readonly signatureRequired: string;
}

/** One locale's whole capture vocabulary. */
const CAPTURE_CATALOGUE: Readonly<Record<FormCopyLocale, CaptureMessages>> = {
  en: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'en')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Choose a file for ${name}.`
        : `Capture ${introNoun(kind, 'en')} for ${name}.`,
    required: 'Required.',
    requiredMarker: '(required)',
    cancel: 'Cancel',
    startLive: (kind) =>
      kind === 'image'
        ? 'Use camera'
        : kind === 'audio'
          ? 'Use microphone'
          : kind === 'video'
            ? 'Use camera and microphone'
            : 'Use a file',
    stopLive: (kind) =>
      kind === 'image' ? 'Stop camera' : kind === 'file' ? 'Stop' : 'Stop recording',
    takePhoto: 'Take photo',
    switchCamera: 'Switch camera',
    startRecording: 'Start recording',
    stopRecording: 'Stop recording',
    chooseFile: (kind) => `Choose ${chosenNoun(kind, 'en')} you already have`,
    permissionExplanation: (device, kind, _name) => {
      if (kind === 'video') {
        return 'Your browser will ask for camera and microphone access. Nothing is recorded until you start recording.';
      }
      if (kind === 'image') {
        return 'Your browser will ask for camera access. Nothing is recorded until you take a photo.';
      }
      if (kind === 'audio') {
        return 'Your browser will ask for microphone access. Nothing is recorded until you start recording.';
      }
      return device === 'camera'
        ? 'Your browser will ask for camera access. You can also choose a file you already have.'
        : 'Your browser will ask for microphone access. You can also choose a file you already have.';
    },
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'Camera and microphone access is blocked for this site. Allow both in your browser settings, then choose Ask again.'
        : device === 'camera'
          ? 'Camera access is blocked for this site. Allow camera access in your browser settings, then choose Ask again.'
          : 'Microphone access is blocked for this site. Allow microphone access in your browser settings, then choose Ask again.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'The camera and microphone request was closed before it was answered. Choose Ask again to ask once more.'
        : device === 'camera'
          ? 'The camera request was closed before it was answered. Choose Ask again to ask once more.'
          : 'The microphone request was closed before it was answered. Choose Ask again to ask once more.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'No camera or microphone was found on this device. Connect both and choose Ask again.'
        : device === 'camera'
          ? 'No camera was found on this device. Connect one and choose Ask again.'
          : 'No microphone was found on this device. Connect one and choose Ask again.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'The camera and microphone are in use by another application. Close the other app and choose Ask again.'
        : device === 'camera'
          ? 'The camera is in use by another application. Close the other app and choose Ask again.'
          : 'The microphone is in use by another application. Close the other app and choose Ask again.',
    insecure:
      'Camera and microphone access need a secure page. Open this page over https or on localhost.',
    unsupportedRecorder: (kind) =>
      `This browser cannot record here. Choose ${chosenNoun(kind, 'en')} you already have.`,
    deviceFailed: 'The camera or microphone did not start. Choose Ask again.',
    recorderStopped: 'Recording stopped unexpectedly. Try again.',
    recorderFailedToStart: 'Recording could not start. Try again.',
    cameraNotReady: 'The camera is not ready yet. Wait a moment, then take the photo.',
    imageNotDrawn: 'The browser could not make a photo of the camera view. Try again.',
    emptyCapture: 'Nothing was captured. Try again.',
    askAgain: 'Ask again',
    recordingState: (elapsed) => `Recording · ${elapsed}`,
    recordedState: (elapsed) => `Recorded · ${elapsed}`,
    recordingStarted: 'Recording started.',
    recordingStopped: (elapsed) => `Recording stopped at ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Use this photo'
        : kind === 'audio'
          ? 'Use this recording'
          : kind === 'video'
            ? 'Use this video'
            : 'Use this file',
    retake: (kind) =>
      kind === 'image'
        ? 'Take another photo'
        : kind === 'audio'
          ? 'Record again'
          : kind === 'video'
            ? 'Record another video'
            : 'Choose another file',
    saving: 'Saving…',
    stored: () => 'Saved.',
    openPreview: (kind) => `Open the captured ${nounOf(kind, 'en')} in a new tab`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Captured audio preview'
        : kind === 'video'
          ? 'Captured video preview'
          : 'Captured media preview',
    livePreview: (kind) => (kind === 'image' ? 'Live camera view' : 'Live video preview'),
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} is ${mediaTypeNameIn('en', mediaType)}. This field takes ${pluralList('en', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} is ${size}. The limit is ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name} is ${size}. The smallest allowed is ${limit}.`,
    fileUnreadable: (name) =>
      `${name} has a type this browser cannot read. Choose a file with a known type.`,
    storeFailed: () => 'The file was not stored.',
    signatureTitle: 'Add a signature',
    signatureIntro: (name) => `Sign for ${name}.`,
    signatureModeLegend: 'How do you want to sign?',
    signatureModeDraw: 'Draw with your mouse or finger',
    signatureModeType: 'Type your name',
    signatureModeUpload: 'Upload an image of your signature',
    signatureDrawHelp:
      'Draw your signature in the box with a mouse, finger or stylus. You can also type your name or upload an image.',
    signatureTypedLabel: 'Type your full name',
    signatureTypedPlaceholder: 'e.g. Alex Morgan',
    signatureUploadLabel: 'Choose an image of your signature',
    signatureClear: 'Clear',
    signatureUndo: 'Undo',
    signatureUse: 'Use this signature',
    signatureEmpty: 'Draw your signature above.',
    signatureDrawn: 'Signature drawn.',
    signatureStrokeTooShort: 'Draw a longer stroke, or type your name instead.',
    signatureTypedRequired: 'Type your name before using it.',
    signatureImageRequired: 'Choose an image before using it.',
    signatureCanvasUnavailable:
      'This browser cannot draw a signature here. Type your name instead.',
    signatureSaving: 'Saving the signature…',
    signatureStored: 'Signature saved.',
    signatureStoreFailed: () => 'The signature was not stored.',
    signatureUploadRefused: () => 'The image could not be used.',
    signatureNotAnImage: (name) => `${name} is not an image. Choose an image file.`,
    signatureRequired: 'Required.',
  },
  es: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'es')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Elige un archivo para ${name}.`
        : `Captura ${introNoun(kind, 'es')} para ${name}.`,
    required: 'Obligatorio.',
    requiredMarker: '(obligatorio)',
    cancel: 'Cancelar',
    startLive: (kind) =>
      kind === 'image'
        ? 'Usar la cámara'
        : kind === 'audio'
          ? 'Usar el micrófono'
          : kind === 'video'
            ? 'Usar cámara y micrófono'
            : 'Usar un archivo',
    stopLive: (kind) =>
      kind === 'image' ? 'Detener la cámara' : kind === 'file' ? 'Detener' : 'Detener la grabación',
    takePhoto: 'Tomar una foto',
    switchCamera: 'Cambiar de cámara',
    startRecording: 'Iniciar la grabación',
    stopRecording: 'Detener la grabación',
    chooseFile: (kind) => `Elige ${chosenNoun(kind, 'es')} que ya tengas`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'El navegador pedirá acceso a la cámara y al micrófono. No se graba nada hasta que inicies la grabación.'
        : kind === 'audio'
          ? 'El navegador pedirá acceso al micrófono. No se graba nada hasta que inicies la grabación.'
          : 'El navegador pedirá acceso a la cámara. No se graba nada hasta que tomes la foto.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'El acceso a la cámara y al micrófono está bloqueado para este sitio. Permite ambos en la configuración del navegador y elige Preguntar de nuevo.'
        : device === 'camera'
          ? 'El acceso a la cámara está bloqueado para este sitio. Permite la cámara en la configuración del navegador y elige Preguntar de nuevo.'
          : 'El acceso al micrófono está bloqueado para este sitio. Permite el micrófono en la configuración del navegador y elige Preguntar de nuevo.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'La solicitud de cámara y micrófono se cerró sin responder. Elige Preguntar de nuevo para volver a intentarlo.'
        : device === 'camera'
          ? 'La solicitud de cámara se cerró sin responder. Elige Preguntar de nuevo para volver a intentarlo.'
          : 'La solicitud de micrófono se cerró sin responder. Elige Preguntar de nuevo para volver a intentarlo.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'No se encontró ninguna cámara ni micrófono en este dispositivo. Conéctalos y elige Preguntar de nuevo.'
        : device === 'camera'
          ? 'No se encontró ninguna cámara en este dispositivo. Conecta una y elige Preguntar de nuevo.'
          : 'No se encontró ningún micrófono en este dispositivo. Conecta uno y elige Preguntar de nuevo.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'La cámara y el micrófono están siendo usados por otra aplicación. Cierra la otra aplicación y elige Preguntar de nuevo.'
        : device === 'camera'
          ? 'La cámara está siendo usada por otra aplicación. Cierra la otra aplicación y elige Preguntar de nuevo.'
          : 'El micrófono está siendo usado por otra aplicación. Cierra la otra aplicación y elige Preguntar de nuevo.',
    insecure:
      'El acceso a la cámara y al micrófono necesita una página segura. Abre esta página por https o en localhost.',
    unsupportedRecorder: (kind) =>
      `Este navegador no puede grabar aquí. Elige ${chosenNoun(kind, 'es')} que ya tengas.`,
    deviceFailed: 'La cámara o el micrófono no se iniciaron. Elige Preguntar de nuevo.',
    recorderStopped: 'La grabación se detuvo de forma inesperada. Inténtalo de nuevo.',
    recorderFailedToStart: 'La grabación no pudo empezar. Inténtalo de nuevo.',
    cameraNotReady: 'La cámara aún no está lista. Espera un momento y toma la foto.',
    imageNotDrawn:
      'El navegador no pudo crear una foto de la vista de la cámara. Inténtalo de nuevo.',
    emptyCapture: 'No se capturó nada. Inténtalo de nuevo.',
    askAgain: 'Preguntar de nuevo',
    recordingState: (elapsed) => `Grabando · ${elapsed}`,
    recordedState: (elapsed) => `Grabado · ${elapsed}`,
    recordingStarted: 'Grabación iniciada.',
    recordingStopped: (elapsed) => `Grabación detenida en ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Usar esta foto'
        : kind === 'audio'
          ? 'Usar esta grabación'
          : kind === 'video'
            ? 'Usar este vídeo'
            : 'Usar este archivo',
    retake: (kind) =>
      kind === 'image'
        ? 'Tomar otra foto'
        : kind === 'audio'
          ? 'Grabar de nuevo'
          : kind === 'video'
            ? 'Grabar otro vídeo'
            : 'Elegir otro archivo',
    saving: 'Guardando…',
    stored: () => 'Guardado.',
    openPreview: (kind) => `Abrir ${nounOf(kind, 'es')} capturado en una pestaña nueva`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Vista previa del audio capturado'
        : kind === 'video'
          ? 'Vista previa del vídeo capturado'
          : 'Vista previa del archivo capturado',
    livePreview: (kind) =>
      kind === 'image' ? 'Vista en directo de la cámara' : 'Vista previa en directo del vídeo',
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} es ${mediaTypeNameIn('es', mediaType)}. Este campo acepta ${pluralList('es', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} pesa ${size}. El límite es ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name} pesa ${size}. El mínimo es ${limit}.`,
    fileUnreadable: (name) =>
      `${name} tiene un tipo que este navegador no puede leer. Elige un archivo con un tipo conocido.`,
    storeFailed: () => 'El archivo no se guardó.',
    signatureTitle: 'Añadir una firma',
    signatureIntro: (name) => `Firma para ${name}.`,
    signatureModeLegend: '¿Cómo quieres firmar?',
    signatureModeDraw: 'Dibuja con el ratón o el dedo',
    signatureModeType: 'Escribe tu nombre',
    signatureModeUpload: 'Sube una imagen de tu firma',
    signatureDrawHelp:
      'Dibuja tu firma en el recuadro con el ratón, el dedo o un lápiz. También puedes escribir tu nombre o subir una imagen.',
    signatureTypedLabel: 'Escribe tu nombre completo',
    signatureTypedPlaceholder: 'p. ej. Alex Morgan',
    signatureUploadLabel: 'Elige una imagen de tu firma',
    signatureClear: 'Borrar',
    signatureUndo: 'Deshacer',
    signatureUse: 'Usar esta firma',
    signatureEmpty: 'Dibuja tu firma arriba.',
    signatureDrawn: 'Firma dibujada.',
    signatureStrokeTooShort: 'Dibuja un trazo más largo o escribe tu nombre.',
    signatureTypedRequired: 'Escribe tu nombre antes de usarlo.',
    signatureImageRequired: 'Elige una imagen antes de usarla.',
    signatureCanvasUnavailable:
      'Este navegador no puede dibujar una firma aquí. Escribe tu nombre en su lugar.',
    signatureSaving: 'Guardando la firma…',
    signatureStored: 'Firma guardada.',
    signatureStoreFailed: () => 'La firma no se guardó.',
    signatureUploadRefused: () => 'No se pudo usar la imagen.',
    signatureNotAnImage: (name) => `${name} no es una imagen. Elige un archivo de imagen.`,
    signatureRequired: 'Obligatorio.',
  },
  pt: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'pt')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Escolha um ficheiro para ${name}.`
        : `Capture ${introNoun(kind, 'pt')} para ${name}.`,
    required: 'Obrigatório.',
    requiredMarker: '(obrigatório)',
    cancel: 'Cancelar',
    startLive: (kind) =>
      kind === 'image'
        ? 'Usar a câmara'
        : kind === 'audio'
          ? 'Usar o microfone'
          : kind === 'video'
            ? 'Usar câmara e microfone'
            : 'Usar um ficheiro',
    stopLive: (kind) =>
      kind === 'image' ? 'Parar a câmara' : kind === 'file' ? 'Parar' : 'Parar a gravação',
    takePhoto: 'Tirar fotografia',
    switchCamera: 'Mudar de câmara',
    startRecording: 'Iniciar a gravação',
    stopRecording: 'Parar a gravação',
    chooseFile: (kind) => `Escolha ${chosenNoun(kind, 'pt')} que já tenha`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'O navegador vai pedir acesso à câmara e ao microfone. Nada é gravado até iniciar a gravação.'
        : kind === 'audio'
          ? 'O navegador vai pedir acesso ao microfone. Nada é gravado até iniciar a gravação.'
          : 'O navegador vai pedir acesso à câmara. Nada é gravado até tirar a fotografia.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'O acesso à câmara e ao microfone está bloqueado para este site. Permita ambos nas definições do navegador e escolha Perguntar novamente.'
        : device === 'camera'
          ? 'O acesso à câmara está bloqueado para este site. Permita a câmara nas definições do navegador e escolha Perguntar novamente.'
          : 'O acesso ao microfone está bloqueado para este site. Permita o microfone nas definições do navegador e escolha Perguntar novamente.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'O pedido de câmara e microfone foi fechado sem resposta. Escolha Perguntar novamente para tentar outra vez.'
        : device === 'camera'
          ? 'O pedido de câmara foi fechado sem resposta. Escolha Perguntar novamente para tentar outra vez.'
          : 'O pedido de microfone foi fechado sem resposta. Escolha Perguntar novamente para tentar outra vez.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'Não foi encontrada nenhuma câmara nem microfone neste dispositivo. Ligue-os e escolha Perguntar novamente.'
        : device === 'camera'
          ? 'Não foi encontrada nenhuma câmara neste dispositivo. Ligue uma e escolha Perguntar novamente.'
          : 'Não foi encontrado nenhum microfone neste dispositivo. Ligue um e escolha Perguntar novamente.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'A câmara e o microfone estão a ser usados por outra aplicação. Feche a outra aplicação e escolha Perguntar novamente.'
        : device === 'camera'
          ? 'A câmara está a ser usada por outra aplicação. Feche a outra aplicação e escolha Perguntar novamente.'
          : 'O microfone está a ser usado por outra aplicação. Feche a outra aplicação e escolha Perguntar novamente.',
    insecure:
      'O acesso à câmara e ao microfone precisa de uma página segura. Abra esta página por https ou em localhost.',
    unsupportedRecorder: (kind) =>
      `Este navegador não consegue gravar aqui. Escolha ${chosenNoun(kind, 'pt')} que já tenha.`,
    deviceFailed: 'A câmara ou o microfone não iniciaram. Escolha Perguntar novamente.',
    recorderStopped: 'A gravação parou inesperadamente. Tente novamente.',
    recorderFailedToStart: 'A gravação não conseguiu começar. Tente novamente.',
    cameraNotReady: 'A câmara ainda não está pronta. Aguarde um momento e tire a fotografia.',
    imageNotDrawn:
      'O navegador não conseguiu criar uma fotografia da vista da câmara. Tente novamente.',
    emptyCapture: 'Nada foi capturado. Tente novamente.',
    askAgain: 'Perguntar novamente',
    recordingState: (elapsed) => `A gravar · ${elapsed}`,
    recordedState: (elapsed) => `Gravado · ${elapsed}`,
    recordingStarted: 'Gravação iniciada.',
    recordingStopped: (elapsed) => `Gravação parada em ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Usar esta fotografia'
        : kind === 'audio'
          ? 'Usar esta gravação'
          : kind === 'video'
            ? 'Usar este vídeo'
            : 'Usar este ficheiro',
    retake: (kind) =>
      kind === 'image'
        ? 'Tirar outra fotografia'
        : kind === 'audio'
          ? 'Gravar novamente'
          : kind === 'video'
            ? 'Gravar outro vídeo'
            : 'Escolher outro ficheiro',
    saving: 'A guardar…',
    stored: () => 'Guardado.',
    openPreview: (kind) => `Abrir ${nounOf(kind, 'pt')} capturado num novo separador`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Pré-visualização do áudio capturado'
        : kind === 'video'
          ? 'Pré-visualização do vídeo capturado'
          : 'Pré-visualização do ficheiro capturado',
    livePreview: (kind) =>
      kind === 'image' ? 'Vista da câmara em direto' : 'Pré-visualização do vídeo em direto',
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} é ${mediaTypeNameIn('pt', mediaType)}. Este campo aceita ${pluralList('pt', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} tem ${size}. O limite é ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name} tem ${size}. O mínimo é ${limit}.`,
    fileUnreadable: (name) =>
      `${name} tem um tipo que este navegador não consegue ler. Escolha um ficheiro com um tipo conhecido.`,
    storeFailed: () => 'O ficheiro não foi guardado.',
    signatureTitle: 'Adicionar uma assinatura',
    signatureIntro: (name) => `Assine por ${name}.`,
    signatureModeLegend: 'Como quer assinar?',
    signatureModeDraw: 'Desenhe com o rato ou o dedo',
    signatureModeType: 'Escreva o seu nome',
    signatureModeUpload: 'Carregue uma imagem da sua assinatura',
    signatureDrawHelp:
      'Desenhe a sua assinatura na caixa com o rato, o dedo ou um lápis. Também pode escrever o seu nome ou carregar uma imagem.',
    signatureTypedLabel: 'Escreva o seu nome completo',
    signatureTypedPlaceholder: 'por exemplo, Alex Morgan',
    signatureUploadLabel: 'Escolha uma imagem da sua assinatura',
    signatureClear: 'Limpar',
    signatureUndo: 'Desfazer',
    signatureUse: 'Usar esta assinatura',
    signatureEmpty: 'Desenhe a sua assinatura acima.',
    signatureDrawn: 'Assinatura desenhada.',
    signatureStrokeTooShort: 'Desenhe um traço mais longo ou escreva o seu nome.',
    signatureTypedRequired: 'Escreva o seu nome antes de o usar.',
    signatureImageRequired: 'Escolha uma imagem antes de a usar.',
    signatureCanvasUnavailable:
      'Este navegador não consegue desenhar uma assinatura aqui. Escreva o seu nome.',
    signatureSaving: 'A guardar a assinatura…',
    signatureStored: 'Assinatura guardada.',
    signatureStoreFailed: () => 'A assinatura não foi guardada.',
    signatureUploadRefused: () => 'Não foi possível usar a imagem.',
    signatureNotAnImage: (name) => `${name} não é uma imagem. Escolha um ficheiro de imagem.`,
    signatureRequired: 'Obrigatório.',
  },
  fr: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'fr')} : ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Choisissez un fichier pour ${name}.`
        : `Capturez ${introNoun(kind, 'fr')} pour ${name}.`,
    required: 'Obligatoire.',
    requiredMarker: '(obligatoire)',
    cancel: 'Annuler',
    startLive: (kind) =>
      kind === 'image'
        ? 'Utiliser la caméra'
        : kind === 'audio'
          ? 'Utiliser le micro'
          : kind === 'video'
            ? 'Utiliser la caméra et le micro'
            : 'Utiliser un fichier',
    stopLive: (kind) =>
      kind === 'image'
        ? 'Arrêter la caméra'
        : kind === 'file'
          ? 'Arrêter'
          : "Arrêter l'enregistrement",
    takePhoto: 'Prendre une photo',
    switchCamera: 'Changer de caméra',
    startRecording: "Démarrer l'enregistrement",
    stopRecording: "Arrêter l'enregistrement",
    chooseFile: (kind) => `Choisissez ${chosenNoun(kind, 'fr')} que vous avez déjà`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'Le navigateur va demander l’accès à la caméra et au micro. Rien n’est enregistré avant que vous ne démarriez l’enregistrement.'
        : kind === 'audio'
          ? 'Le navigateur va demander l’accès au micro. Rien n’est enregistré avant que vous ne démarriez l’enregistrement.'
          : 'Le navigateur va demander l’accès à la caméra. Rien n’est enregistré avant que vous ne preniez la photo.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'L’accès à la caméra et au micro est bloqué pour ce site. Autorisez les deux dans les réglages du navigateur, puis choisissez Demander à nouveau.'
        : device === 'camera'
          ? 'L’accès à la caméra est bloqué pour ce site. Autorisez la caméra dans les réglages du navigateur, puis choisissez Demander à nouveau.'
          : 'L’accès au micro est bloqué pour ce site. Autorisez le micro dans les réglages du navigateur, puis choisissez Demander à nouveau.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'La demande de caméra et de micro a été fermée sans réponse. Choisissez Demander à nouveau pour réessayer.'
        : device === 'camera'
          ? 'La demande de caméra a été fermée sans réponse. Choisissez Demander à nouveau pour réessayer.'
          : 'La demande de micro a été fermée sans réponse. Choisissez Demander à nouveau pour réessayer.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'Aucune caméra ni aucun micro n’a été trouvé sur cet appareil. Branchez-les et choisissez Demander à nouveau.'
        : device === 'camera'
          ? 'Aucune caméra n’a été trouvée sur cet appareil. Branchez-en une et choisissez Demander à nouveau.'
          : 'Aucun micro n’a été trouvé sur cet appareil. Branchez-en un et choisissez Demander à nouveau.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'La caméra et le micro sont utilisés par une autre application. Fermez l’autre application et choisissez Demander à nouveau.'
        : device === 'camera'
          ? 'La caméra est utilisée par une autre application. Fermez l’autre application et choisissez Demander à nouveau.'
          : 'Le micro est utilisé par une autre application. Fermez l’autre application et choisissez Demander à nouveau.',
    insecure:
      'L’accès à la caméra et au micro nécessite une page sécurisée. Ouvrez cette page en https ou sur localhost.',
    unsupportedRecorder: (kind) =>
      `Ce navigateur ne peut pas enregistrer ici. Choisissez ${chosenNoun(kind, 'fr')} que vous avez déjà.`,
    deviceFailed: 'La caméra ou le micro n’a pas démarré. Choisissez Demander à nouveau.',
    recorderStopped: 'L’enregistrement s’est arrêté de façon inattendue. Réessayez.',
    recorderFailedToStart: 'L’enregistrement n’a pas pu démarrer. Réessayez.',
    cameraNotReady: 'La caméra n’est pas encore prête. Attendez un instant, puis prenez la photo.',
    imageNotDrawn:
      'Le navigateur n’a pas pu créer de photo à partir de la vue de la caméra. Réessayez.',
    emptyCapture: 'Rien n’a été capturé. Réessayez.',
    askAgain: 'Demander à nouveau',
    recordingState: (elapsed) => `Enregistrement · ${elapsed}`,
    recordedState: (elapsed) => `Enregistré · ${elapsed}`,
    recordingStarted: 'Enregistrement démarré.',
    recordingStopped: (elapsed) => `Enregistrement arrêté à ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Utiliser cette photo'
        : kind === 'audio'
          ? 'Utiliser cet enregistrement'
          : kind === 'video'
            ? 'Utiliser cette vidéo'
            : 'Utiliser ce fichier',
    retake: (kind) =>
      kind === 'image'
        ? 'Prendre une autre photo'
        : kind === 'audio'
          ? 'Enregistrer à nouveau'
          : kind === 'video'
            ? 'Enregistrer une autre vidéo'
            : 'Choisir un autre fichier',
    saving: 'Enregistrement…',
    stored: () => 'Enregistré.',
    openPreview: (kind) => `Ouvrir ${nounOf(kind, 'fr')} capturé dans un nouvel onglet`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Aperçu de l’audio capturé'
        : kind === 'video'
          ? 'Aperçu de la vidéo capturée'
          : 'Aperçu du média capturé',
    livePreview: (kind) =>
      kind === 'image' ? 'Vue en direct de la caméra' : 'Aperçu vidéo en direct',
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} est ${mediaTypeNameIn('fr', mediaType)}. Ce champ accepte ${pluralList('fr', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} pèse ${size}. La limite est ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name} pèse ${size}. Le minimum est ${limit}.`,
    fileUnreadable: (name) =>
      `${name} a un type que ce navigateur ne peut pas lire. Choisissez un fichier d’un type connu.`,
    storeFailed: () => 'Le fichier n’a pas été enregistré.',
    signatureTitle: 'Ajouter une signature',
    signatureIntro: (name) => `Signez pour ${name}.`,
    signatureModeLegend: 'Comment voulez-vous signer ?',
    signatureModeDraw: 'Dessinez avec la souris ou le doigt',
    signatureModeType: 'Saisissez votre nom',
    signatureModeUpload: 'Téléversez une image de votre signature',
    signatureDrawHelp:
      'Dessinez votre signature dans le cadre avec la souris, le doigt ou un stylet. Vous pouvez aussi saisir votre nom ou téléverser une image.',
    signatureTypedLabel: 'Saisissez votre nom complet',
    signatureTypedPlaceholder: 'par exemple, Alex Morgan',
    signatureUploadLabel: 'Choisissez une image de votre signature',
    signatureClear: 'Effacer',
    signatureUndo: 'Annuler',
    signatureUse: 'Utiliser cette signature',
    signatureEmpty: 'Dessinez votre signature ci-dessus.',
    signatureDrawn: 'Signature dessinée.',
    signatureStrokeTooShort: 'Dessinez un trait plus long, ou saisissez votre nom.',
    signatureTypedRequired: 'Saisissez votre nom avant de l’utiliser.',
    signatureImageRequired: 'Choisissez une image avant de l’utiliser.',
    signatureCanvasUnavailable:
      'Ce navigateur ne peut pas dessiner de signature ici. Saisissez votre nom.',
    signatureSaving: 'Enregistrement de la signature…',
    signatureStored: 'Signature enregistrée.',
    signatureStoreFailed: () => 'La signature n’a pas été enregistrée.',
    signatureUploadRefused: () => 'L’image n’a pas pu être utilisée.',
    signatureNotAnImage: (name) => `${name} n’est pas une image. Choisissez un fichier image.`,
    signatureRequired: 'Obligatoire.',
  },
  ar: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'ar')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file' ? `اختر ملفًا لـ ${name}.` : `التقط ${introNoun(kind, 'ar')} لـ ${name}.`,
    required: 'مطلوب.',
    requiredMarker: '(مطلوب)',
    cancel: 'إلغاء',
    startLive: (kind) =>
      kind === 'image'
        ? 'استخدام الكاميرا'
        : kind === 'audio'
          ? 'استخدام الميكروفون'
          : kind === 'video'
            ? 'استخدام الكاميرا والميكروفون'
            : 'استخدام ملف',
    stopLive: (kind) =>
      kind === 'image' ? 'إيقاف الكاميرا' : kind === 'file' ? 'إيقاف' : 'إيقاف التسجيل',
    takePhoto: 'التقاط صورة',
    switchCamera: 'تبديل الكاميرا',
    startRecording: 'بدء التسجيل',
    stopRecording: 'إيقاف التسجيل',
    chooseFile: (kind) => `اختر ${chosenNoun(kind, 'ar')} لديك بالفعل`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'سيطلب المتصفح الوصول إلى الكاميرا والميكروفون. لا يُسجَّل شيء حتى تبدأ التسجيل.'
        : kind === 'audio'
          ? 'سيطلب المتصفح الوصول إلى الميكروفون. لا يُسجَّل شيء حتى تبدأ التسجيل.'
          : 'سيطلب المتصفح الوصول إلى الكاميرا. لا يُسجَّل شيء حتى تلتقط الصورة.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'الوصول إلى الكاميرا والميكروفون محظور لهذا الموقع. اسمح بهما في إعدادات المتصفح ثم اختر اسأل مرة أخرى.'
        : device === 'camera'
          ? 'الوصول إلى الكاميرا محظور لهذا الموقع. اسمح بالكاميرا في إعدادات المتصفح ثم اختر اسأل مرة أخرى.'
          : 'الوصول إلى الميكروفون محظور لهذا الموقع. اسمح بالميكروفون في إعدادات المتصفح ثم اختر اسأل مرة أخرى.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'أُغلق طلب الكاميرا والميكروفون قبل الرد عليه. اختر اسأل مرة أخرى للمحاولة من جديد.'
        : device === 'camera'
          ? 'أُغلق طلب الكاميرا قبل الرد عليه. اختر اسأل مرة أخرى للمحاولة من جديد.'
          : 'أُغلق طلب الميكروفون قبل الرد عليه. اختر اسأل مرة أخرى للمحاولة من جديد.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'لم يُعثر على كاميرا أو ميكروفون على هذا الجهاز. وصّلهما ثم اختر اسأل مرة أخرى.'
        : device === 'camera'
          ? 'لم يُعثر على كاميرا على هذا الجهاز. وصّل واحدة ثم اختر اسأل مرة أخرى.'
          : 'لم يُعثر على ميكروفون على هذا الجهاز. وصّل واحدًا ثم اختر اسأل مرة أخرى.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'الكاميرا والميكروفون قيد الاستخدام في تطبيق آخر. أغلق التطبيق الآخر ثم اختر اسأل مرة أخرى.'
        : device === 'camera'
          ? 'الكاميرا قيد الاستخدام في تطبيق آخر. أغلق التطبيق الآخر ثم اختر اسأل مرة أخرى.'
          : 'الميكروفون قيد الاستخدام في تطبيق آخر. أغلق التطبيق الآخر ثم اختر اسأل مرة أخرى.',
    insecure:
      'يحتاج الوصول إلى الكاميرا والميكروفون إلى صفحة آمنة. افتح هذه الصفحة عبر https أو على localhost.',
    unsupportedRecorder: (kind) =>
      `هذا المتصفح لا يستطيع التسجيل هنا. اختر ${chosenNoun(kind, 'ar')} لديك بالفعل.`,
    deviceFailed: 'لم تبدأ الكاميرا أو الميكروفون. اختر اسأل مرة أخرى.',
    recorderStopped: 'توقف التسجيل بشكل غير متوقع. حاول مرة أخرى.',
    recorderFailedToStart: 'تعذّر بدء التسجيل. حاول مرة أخرى.',
    cameraNotReady: 'الكاميرا ليست جاهزة بعد. انتظر لحظة ثم التقط الصورة.',
    imageNotDrawn: 'تعذّر على المتصفح إنشاء صورة من عرض الكاميرا. حاول مرة أخرى.',
    emptyCapture: 'لم يُلتقط شيء. حاول مرة أخرى.',
    askAgain: 'اسأل مرة أخرى',
    recordingState: (elapsed) => `جارٍ التسجيل · ${elapsed}`,
    recordedState: (elapsed) => `مسجَّل · ${elapsed}`,
    recordingStarted: 'بدأ التسجيل.',
    recordingStopped: (elapsed) => `توقف التسجيل عند ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'استخدام هذه الصورة'
        : kind === 'audio'
          ? 'استخدام هذا التسجيل'
          : kind === 'video'
            ? 'استخدام هذا الفيديو'
            : 'استخدام هذا الملف',
    retake: (kind) =>
      kind === 'image'
        ? 'التقاط صورة أخرى'
        : kind === 'audio'
          ? 'التسجيل مرة أخرى'
          : kind === 'video'
            ? 'تسجيل فيديو آخر'
            : 'اختيار ملف آخر',
    saving: 'جارٍ الحفظ…',
    stored: () => 'تم الحفظ.',
    openPreview: (kind) => `فتح ${nounOf(kind, 'ar')} الملتقط في تبويب جديد`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'معاينة الصوت الملتقط'
        : kind === 'video'
          ? 'معاينة الفيديو الملتقط'
          : 'معاينة الوسائط الملتقطة',
    livePreview: (kind) => (kind === 'image' ? 'عرض الكاميرا المباشر' : 'معاينة الفيديو المباشرة'),
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} هو ${mediaTypeNameIn('ar', mediaType)}. يقبل هذا الحقل ${pluralList('ar', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} حجمه ${size}. الحد ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name} حجمه ${size}. الحد الأدنى ${limit}.`,
    fileUnreadable: (name) =>
      `${name} من نوع لا يستطيع هذا المتصفح قراءته. اختر ملفًا من نوع معروف.`,
    storeFailed: () => 'لم يُحفظ الملف.',
    signatureTitle: 'إضافة توقيع',
    signatureIntro: (name) => `وقّع لـ ${name}.`,
    signatureModeLegend: 'كيف تريد التوقيع؟',
    signatureModeDraw: 'ارسم بالفأرة أو بالإصبع',
    signatureModeType: 'اكتب اسمك',
    signatureModeUpload: 'ارفع صورة لتوقيعك',
    signatureDrawHelp:
      'ارسم توقيعك في المربع بالفأرة أو الإصبع أو القلم. يمكنك أيضًا كتابة اسمك أو رفع صورة.',
    signatureTypedLabel: 'اكتب اسمك الكامل',
    signatureTypedPlaceholder: 'مثلًا، أليكس مورغان',
    signatureUploadLabel: 'اختر صورة لتوقيعك',
    signatureClear: 'مسح',
    signatureUndo: 'تراجع',
    signatureUse: 'استخدام هذا التوقيع',
    signatureEmpty: 'ارسم توقيعك أعلاه.',
    signatureDrawn: 'تم رسم التوقيع.',
    signatureStrokeTooShort: 'ارسم خطًا أطول، أو اكتب اسمك بدلًا من ذلك.',
    signatureTypedRequired: 'اكتب اسمك قبل استخدامه.',
    signatureImageRequired: 'اختر صورة قبل استخدامها.',
    signatureCanvasUnavailable: 'هذا المتصفح لا يستطيع رسم توقيع هنا. اكتب اسمك بدلًا من ذلك.',
    signatureSaving: 'جارٍ حفظ التوقيع…',
    signatureStored: 'تم حفظ التوقيع.',
    signatureStoreFailed: () => 'لم يُحفظ التوقيع.',
    signatureUploadRefused: () => 'تعذّر استخدام الصورة.',
    signatureNotAnImage: (name) => `${name} ليس صورة. اختر ملف صورة.`,
    signatureRequired: 'مطلوب.',
  },
  de: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'de')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Wählen Sie eine Datei für ${name}.`
        : `Erfassen Sie ${introNoun(kind, 'de')} für ${name}.`,
    required: 'Erforderlich.',
    requiredMarker: '(erforderlich)',
    cancel: 'Abbrechen',
    startLive: (kind) =>
      kind === 'image'
        ? 'Kamera verwenden'
        : kind === 'audio'
          ? 'Mikrofon verwenden'
          : kind === 'video'
            ? 'Kamera und Mikrofon verwenden'
            : 'Datei verwenden',
    stopLive: (kind) =>
      kind === 'image' ? 'Kamera stoppen' : kind === 'file' ? 'Stoppen' : 'Aufnahme stoppen',
    takePhoto: 'Foto aufnehmen',
    switchCamera: 'Kamera wechseln',
    startRecording: 'Aufnahme starten',
    stopRecording: 'Aufnahme stoppen',
    chooseFile: (kind) => `Wählen Sie ${chosenNoun(kind, 'de')}, die Sie bereits haben`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'Der Browser fragt nach Zugriff auf Kamera und Mikrofon. Es wird nichts aufgezeichnet, bis Sie die Aufnahme starten.'
        : kind === 'audio'
          ? 'Der Browser fragt nach Zugriff auf das Mikrofon. Es wird nichts aufgezeichnet, bis Sie die Aufnahme starten.'
          : 'Der Browser fragt nach Zugriff auf die Kamera. Es wird nichts aufgezeichnet, bis Sie das Foto aufnehmen.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'Der Zugriff auf Kamera und Mikrofon ist für diese Seite gesperrt. Erlauben Sie beides in den Browsereinstellungen und wählen Sie dann Erneut fragen.'
        : device === 'camera'
          ? 'Der Zugriff auf die Kamera ist für diese Seite gesperrt. Erlauben Sie die Kamera in den Browsereinstellungen und wählen Sie dann Erneut fragen.'
          : 'Der Zugriff auf das Mikrofon ist für diese Seite gesperrt. Erlauben Sie das Mikrofon in den Browsereinstellungen und wählen Sie dann Erneut fragen.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'Die Anfrage für Kamera und Mikrofon wurde ohne Antwort geschlossen. Wählen Sie Erneut fragen, um es noch einmal zu versuchen.'
        : device === 'camera'
          ? 'Die Kameraanfrage wurde ohne Antwort geschlossen. Wählen Sie Erneut fragen, um es noch einmal zu versuchen.'
          : 'Die Mikrofonanfrage wurde ohne Antwort geschlossen. Wählen Sie Erneut fragen, um es noch einmal zu versuchen.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'Auf diesem Gerät wurden weder Kamera noch Mikrofon gefunden. Schließen Sie beides an und wählen Sie Erneut fragen.'
        : device === 'camera'
          ? 'Auf diesem Gerät wurde keine Kamera gefunden. Schließen Sie eine an und wählen Sie Erneut fragen.'
          : 'Auf diesem Gerät wurde kein Mikrofon gefunden. Schließen Sie eines an und wählen Sie Erneut fragen.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'Kamera und Mikrofon werden von einer anderen Anwendung verwendet. Schließen Sie die andere Anwendung und wählen Sie Erneut fragen.'
        : device === 'camera'
          ? 'Die Kamera wird von einer anderen Anwendung verwendet. Schließen Sie die andere Anwendung und wählen Sie Erneut fragen.'
          : 'Das Mikrofon wird von einer anderen Anwendung verwendet. Schließen Sie die andere Anwendung und wählen Sie Erneut fragen.',
    insecure:
      'Der Zugriff auf Kamera und Mikrofon braucht eine sichere Seite. Öffnen Sie diese Seite über https oder auf localhost.',
    unsupportedRecorder: (kind) =>
      `Dieser Browser kann hier nicht aufnehmen. Wählen Sie ${chosenNoun(kind, 'de')}, die Sie bereits haben.`,
    deviceFailed: 'Kamera oder Mikrofon ist nicht gestartet. Wählen Sie Erneut fragen.',
    recorderStopped: 'Die Aufnahme wurde unerwartet beendet. Versuchen Sie es erneut.',
    recorderFailedToStart: 'Die Aufnahme konnte nicht starten. Versuchen Sie es erneut.',
    cameraNotReady:
      'Die Kamera ist noch nicht bereit. Warten Sie einen Moment und nehmen Sie dann das Foto auf.',
    imageNotDrawn:
      'Der Browser konnte kein Foto der Kameravorschau erstellen. Versuchen Sie es erneut.',
    emptyCapture: 'Es wurde nichts aufgezeichnet. Versuchen Sie es erneut.',
    askAgain: 'Erneut fragen',
    recordingState: (elapsed) => `Aufnahme · ${elapsed}`,
    recordedState: (elapsed) => `Aufgezeichnet · ${elapsed}`,
    recordingStarted: 'Aufnahme gestartet.',
    recordingStopped: (elapsed) => `Aufnahme bei ${elapsed} beendet.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Dieses Foto verwenden'
        : kind === 'audio'
          ? 'Diese Aufnahme verwenden'
          : kind === 'video'
            ? 'Dieses Video verwenden'
            : 'Diese Datei verwenden',
    retake: (kind) =>
      kind === 'image'
        ? 'Ein weiteres Foto aufnehmen'
        : kind === 'audio'
          ? 'Erneut aufnehmen'
          : kind === 'video'
            ? 'Ein weiteres Video aufnehmen'
            : 'Eine andere Datei wählen',
    saving: 'Wird gespeichert…',
    stored: () => 'Gespeichert.',
    openPreview: (kind) => `Die erfasste ${nounOf(kind, 'de')} in einem neuen Tab öffnen`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Vorschau der aufgenommenen Audiodatei'
        : kind === 'video'
          ? 'Vorschau des aufgenommenen Videos'
          : 'Vorschau der erfassten Datei',
    livePreview: (kind) =>
      kind === 'image' ? 'Live-Vorschau der Kamera' : 'Live-Vorschau des Videos',
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} ist ${mediaTypeNameIn('de', mediaType)}. Dieses Feld akzeptiert ${pluralList('de', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} ist ${size} groß. Zulässig sind ${limit}.`,
    fileTooSmall: (name, size, limit) =>
      `${name} ist ${size} groß. Mindestens nötig sind ${limit}.`,
    fileUnreadable: (name) =>
      `${name} hat einen Typ, den dieser Browser nicht lesen kann. Wählen Sie eine Datei mit einem bekannten Typ.`,
    storeFailed: () => 'Die Datei wurde nicht gespeichert.',
    signatureTitle: 'Unterschrift hinzufügen',
    signatureIntro: (name) => `Für ${name} unterschreiben.`,
    signatureModeLegend: 'Wie möchten Sie unterschreiben?',
    signatureModeDraw: 'Mit Maus oder Finger zeichnen',
    signatureModeType: 'Ihren Namen eingeben',
    signatureModeUpload: 'Ein Bild Ihrer Unterschrift hochladen',
    signatureDrawHelp:
      'Zeichnen Sie Ihre Unterschrift mit Maus, Finger oder Stift in das Feld. Sie können auch Ihren Namen eingeben oder ein Bild hochladen.',
    signatureTypedLabel: 'Geben Sie Ihren vollständigen Namen ein',
    signatureTypedPlaceholder: 'z. B. Alex Morgan',
    signatureUploadLabel: 'Wählen Sie ein Bild Ihrer Unterschrift',
    signatureClear: 'Löschen',
    signatureUndo: 'Rückgängig',
    signatureUse: 'Diese Unterschrift verwenden',
    signatureEmpty: 'Zeichnen Sie Ihre Unterschrift oben.',
    signatureDrawn: 'Unterschrift gezeichnet.',
    signatureStrokeTooShort: 'Zeichnen Sie einen längeren Strich oder geben Sie Ihren Namen ein.',
    signatureTypedRequired: 'Geben Sie Ihren Namen ein, bevor Sie ihn verwenden.',
    signatureImageRequired: 'Wählen Sie ein Bild, bevor Sie es verwenden.',
    signatureCanvasUnavailable:
      'Dieser Browser kann hier keine Unterschrift zeichnen. Geben Sie stattdessen Ihren Namen ein.',
    signatureSaving: 'Unterschrift wird gespeichert…',
    signatureStored: 'Unterschrift gespeichert.',
    signatureStoreFailed: () => 'Die Unterschrift wurde nicht gespeichert.',
    signatureUploadRefused: () => 'Das Bild konnte nicht verwendet werden.',
    signatureNotAnImage: (name) => `${name} ist kein Bild. Wählen Sie eine Bilddatei.`,
    signatureRequired: 'Erforderlich.',
  },
  it: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'it')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Scegli un file per ${name}.`
        : `Acquisisci ${introNoun(kind, 'it')} per ${name}.`,
    required: 'Obbligatorio.',
    requiredMarker: '(obbligatorio)',
    cancel: 'Annulla',
    startLive: (kind) =>
      kind === 'image'
        ? 'Usa la fotocamera'
        : kind === 'audio'
          ? 'Usa il microfono'
          : kind === 'video'
            ? 'Usa fotocamera e microfono'
            : 'Usa un file',
    stopLive: (kind) =>
      kind === 'image'
        ? 'Ferma la fotocamera'
        : kind === 'file'
          ? 'Ferma'
          : 'Ferma la registrazione',
    takePhoto: 'Scatta una foto',
    switchCamera: 'Cambia fotocamera',
    startRecording: 'Avvia la registrazione',
    stopRecording: 'Ferma la registrazione',
    chooseFile: (kind) => `Scegli ${chosenNoun(kind, 'it')} che hai già`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'Il browser chiederà l’accesso alla fotocamera e al microfono. Nulla viene registrato finché non avvii la registrazione.'
        : kind === 'audio'
          ? 'Il browser chiederà l’accesso al microfono. Nulla viene registrato finché non avvii la registrazione.'
          : 'Il browser chiederà l’accesso alla fotocamera. Nulla viene registrato finché non scatti la foto.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'L’accesso a fotocamera e microfono è bloccato per questo sito. Consentili nelle impostazioni del browser, poi scegli Chiedi di nuovo.'
        : device === 'camera'
          ? 'L’accesso alla fotocamera è bloccato per questo sito. Consenti la fotocamera nelle impostazioni del browser, poi scegli Chiedi di nuovo.'
          : 'L’accesso al microfono è bloccato per questo sito. Consenti il microfono nelle impostazioni del browser, poi scegli Chiedi di nuovo.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'La richiesta per fotocamera e microfono è stata chiusa senza risposta. Scegli Chiedi di nuovo per riprovare.'
        : device === 'camera'
          ? 'La richiesta per la fotocamera è stata chiusa senza risposta. Scegli Chiedi di nuovo per riprovare.'
          : 'La richiesta per il microfono è stata chiusa senza risposta. Scegli Chiedi di nuovo per riprovare.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'Su questo dispositivo non sono state trovate fotocamera né microfono. Collegali e scegli Chiedi di nuovo.'
        : device === 'camera'
          ? 'Su questo dispositivo non è stata trovata una fotocamera. Collegala e scegli Chiedi di nuovo.'
          : 'Su questo dispositivo non è stato trovato un microfono. Collegalo e scegli Chiedi di nuovo.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'Fotocamera e microfono sono in uso da un’altra applicazione. Chiudi l’altra applicazione e scegli Chiedi di nuovo.'
        : device === 'camera'
          ? 'La fotocamera è in uso da un’altra applicazione. Chiudi l’altra applicazione e scegli Chiedi di nuovo.'
          : 'Il microfono è in uso da un’altra applicazione. Chiudi l’altra applicazione e scegli Chiedi di nuovo.',
    insecure:
      'L’accesso a fotocamera e microfono richiede una pagina sicura. Apri questa pagina in https o su localhost.',
    unsupportedRecorder: (kind) =>
      `Questo browser non può registrare qui. Scegli ${chosenNoun(kind, 'it')} che hai già.`,
    deviceFailed: 'Fotocamera o microfono non si sono avviati. Scegli Chiedi di nuovo.',
    recorderStopped: 'La registrazione si è fermata inaspettatamente. Riprova.',
    recorderFailedToStart: 'La registrazione non è riuscita a partire. Riprova.',
    cameraNotReady: 'La fotocamera non è ancora pronta. Attendi un momento, poi scatta la foto.',
    imageNotDrawn:
      'Il browser non è riuscito a creare una foto dalla vista della fotocamera. Riprova.',
    emptyCapture: 'Non è stato acquisito nulla. Riprova.',
    askAgain: 'Chiedi di nuovo',
    recordingState: (elapsed) => `Registrazione · ${elapsed}`,
    recordedState: (elapsed) => `Registrato · ${elapsed}`,
    recordingStarted: 'Registrazione avviata.',
    recordingStopped: (elapsed) => `Registrazione fermata a ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Usa questa foto'
        : kind === 'audio'
          ? 'Usa questa registrazione'
          : kind === 'video'
            ? 'Usa questo video'
            : 'Usa questo file',
    retake: (kind) =>
      kind === 'image'
        ? 'Scatta un’altra foto'
        : kind === 'audio'
          ? 'Registra di nuovo'
          : kind === 'video'
            ? 'Registra un altro video'
            : 'Scegli un altro file',
    saving: 'Salvataggio…',
    stored: () => 'Salvato.',
    openPreview: (kind) => `Apri ${nounOf(kind, 'it')} acquisito in una nuova scheda`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Anteprima dell’audio acquisito'
        : kind === 'video'
          ? 'Anteprima del video acquisito'
          : 'Anteprima del file acquisito',
    livePreview: (kind) =>
      kind === 'image' ? 'Vista live della fotocamera' : 'Anteprima video live',
    fileTypeRefused: (name, mediaType, accept) =>
      `${name} è ${mediaTypeNameIn('it', mediaType)}. Questo campo accetta ${pluralList('it', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name} è ${size}. Il limite è ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name} è ${size}. Il minimo è ${limit}.`,
    fileUnreadable: (name) =>
      `${name} ha un tipo che questo browser non riesce a leggere. Scegli un file con un tipo noto.`,
    storeFailed: () => 'Il file non è stato salvato.',
    signatureTitle: 'Aggiungi una firma',
    signatureIntro: (name) => `Firma per ${name}.`,
    signatureModeLegend: 'Come vuoi firmare?',
    signatureModeDraw: 'Disegna con il mouse o il dito',
    signatureModeType: 'Scrivi il tuo nome',
    signatureModeUpload: 'Carica un’immagine della tua firma',
    signatureDrawHelp:
      'Disegna la tua firma nel riquadro con il mouse, il dito o una penna. Puoi anche scrivere il tuo nome o caricare un’immagine.',
    signatureTypedLabel: 'Scrivi il tuo nome completo',
    signatureTypedPlaceholder: 'ad esempio, Alex Morgan',
    signatureUploadLabel: 'Scegli un’immagine della tua firma',
    signatureClear: 'Cancella',
    signatureUndo: 'Annulla',
    signatureUse: 'Usa questa firma',
    signatureEmpty: 'Disegna la tua firma sopra.',
    signatureDrawn: 'Firma disegnata.',
    signatureStrokeTooShort: 'Disegna un tratto più lungo, oppure scrivi il tuo nome.',
    signatureTypedRequired: 'Scrivi il tuo nome prima di usarlo.',
    signatureImageRequired: 'Scegli un’immagine prima di usarla.',
    signatureCanvasUnavailable:
      'Questo browser non può disegnare una firma qui. Scrivi il tuo nome.',
    signatureSaving: 'Salvataggio della firma…',
    signatureStored: 'Firma salvata.',
    signatureStoreFailed: () => 'La firma non è stata salvata.',
    signatureUploadRefused: () => 'L’immagine non è stata utilizzata.',
    signatureNotAnImage: (name) => `${name} non è un’immagine. Scegli un file immagine.`,
    signatureRequired: 'Obbligatorio.',
  },
  ru: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'ru')}: ${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file'
        ? `Выберите файл для ${name}.`
        : `Сделайте ${introNoun(kind, 'ru')} для ${name}.`,
    required: 'Обязательно.',
    requiredMarker: '(обязательно)',
    cancel: 'Отмена',
    startLive: (kind) =>
      kind === 'image'
        ? 'Использовать камеру'
        : kind === 'audio'
          ? 'Использовать микрофон'
          : kind === 'video'
            ? 'Использовать камеру и микрофон'
            : 'Использовать файл',
    stopLive: (kind) =>
      kind === 'image' ? 'Остановить камеру' : kind === 'file' ? 'Остановить' : 'Остановить запись',
    takePhoto: 'Сделать фото',
    switchCamera: 'Сменить камеру',
    startRecording: 'Начать запись',
    stopRecording: 'Остановить запись',
    chooseFile: (kind) => `Выберите ${chosenNoun(kind, 'ru')}, который у вас уже есть`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? 'Браузер запросит доступ к камере и микрофону. Запись не начнётся, пока вы её не запустите.'
        : kind === 'audio'
          ? 'Браузер запросит доступ к микрофону. Запись не начнётся, пока вы её не запустите.'
          : 'Браузер запросит доступ к камере. Снимок не будет сделан, пока вы его не сделаете.',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? 'Доступ к камере и микрофону заблокирован для этого сайта. Разрешите оба в настройках браузера и выберите Спросить снова.'
        : device === 'camera'
          ? 'Доступ к камере заблокирован для этого сайта. Разрешите камеру в настройках браузера и выберите Спросить снова.'
          : 'Доступ к микрофону заблокирован для этого сайта. Разрешите микрофон в настройках браузера и выберите Спросить снова.',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? 'Запрос доступа к камере и микрофону закрыт без ответа. Выберите Спросить снова, чтобы попробовать ещё раз.'
        : device === 'camera'
          ? 'Запрос доступа к камере закрыт без ответа. Выберите Спросить снова, чтобы попробовать ещё раз.'
          : 'Запрос доступа к микрофону закрыт без ответа. Выберите Спросить снова, чтобы попробовать ещё раз.',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? 'На этом устройстве не найдены ни камера, ни микрофон. Подключите их и выберите Спросить снова.'
        : device === 'camera'
          ? 'На этом устройстве не найдена камера. Подключите её и выберите Спросить снова.'
          : 'На этом устройстве не найден микрофон. Подключите его и выберите Спросить снова.',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? 'Камера и микрофон заняты другим приложением. Закройте другое приложение и выберите Спросить снова.'
        : device === 'camera'
          ? 'Камера занята другим приложением. Закройте другое приложение и выберите Спросить снова.'
          : 'Микрофон занят другим приложением. Закройте другое приложение и выберите Спросить снова.',
    insecure:
      'Для доступа к камере и микрофону нужна защищённая страница. Откройте эту страницу по https или на localhost.',
    unsupportedRecorder: (kind) =>
      `Этот браузер не может записывать здесь. Выберите ${chosenNoun(kind, 'ru')}, который у вас уже есть.`,
    deviceFailed: 'Камера или микрофон не запустились. Выберите Спросить снова.',
    recorderStopped: 'Запись неожиданно остановилась. Попробуйте ещё раз.',
    recorderFailedToStart: 'Запись не удалось начать. Попробуйте ещё раз.',
    cameraNotReady: 'Камера ещё не готова. Подождите немного и сделайте фото.',
    imageNotDrawn: 'Браузер не смог сделать снимок с изображения камеры. Попробуйте ещё раз.',
    emptyCapture: 'Ничего не записано. Попробуйте ещё раз.',
    askAgain: 'Спросить снова',
    recordingState: (elapsed) => `Запись · ${elapsed}`,
    recordedState: (elapsed) => `Записано · ${elapsed}`,
    recordingStarted: 'Запись начата.',
    recordingStopped: (elapsed) => `Запись остановлена на ${elapsed}.`,
    applyCapture: (kind) =>
      kind === 'image'
        ? 'Использовать это фото'
        : kind === 'audio'
          ? 'Использовать эту запись'
          : kind === 'video'
            ? 'Использовать это видео'
            : 'Использовать этот файл',
    retake: (kind) =>
      kind === 'image'
        ? 'Сделать другое фото'
        : kind === 'audio'
          ? 'Записать снова'
          : kind === 'video'
            ? 'Записать другое видео'
            : 'Выбрать другой файл',
    saving: 'Сохранение…',
    stored: () => 'Сохранено.',
    openPreview: (kind) => `Открыть ${nounOf(kind, 'ru')} в новой вкладке`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? 'Предпросмотр записанного аудио'
        : kind === 'video'
          ? 'Предпросмотр записанного видео'
          : 'Предпросмотр записанного файла',
    livePreview: (kind) =>
      kind === 'image'
        ? 'Изображение с камеры в реальном времени'
        : 'Видеопредпросмотр в реальном времени',
    fileTypeRefused: (name, mediaType, accept) =>
      `${name}: ${mediaTypeNameIn('ru', mediaType)}. Это поле принимает ${pluralList('ru', accept)}.`,
    fileTooLarge: (name, size, limit) => `${name}: ${size}. Предел: ${limit}.`,
    fileTooSmall: (name, size, limit) => `${name}: ${size}. Минимум: ${limit}.`,
    fileUnreadable: (name) =>
      `${name} имеет тип, который этот браузер не может прочитать. Выберите файл известного типа.`,
    storeFailed: () => 'Файл не сохранён.',
    signatureTitle: 'Добавить подпись',
    signatureIntro: (name) => `Подпишите для ${name}.`,
    signatureModeLegend: 'Как вы хотите подписать?',
    signatureModeDraw: 'Нарисуйте мышью или пальцем',
    signatureModeType: 'Введите ваше имя',
    signatureModeUpload: 'Загрузите изображение своей подписи',
    signatureDrawHelp:
      'Нарисуйте подпись в поле мышью, пальцем или стилусом. Можно также ввести имя или загрузить изображение.',
    signatureTypedLabel: 'Введите полное имя',
    signatureTypedPlaceholder: 'например, Алекс Морган',
    signatureUploadLabel: 'Выберите изображение своей подписи',
    signatureClear: 'Очистить',
    signatureUndo: 'Отменить',
    signatureUse: 'Использовать эту подпись',
    signatureEmpty: 'Нарисуйте подпись выше.',
    signatureDrawn: 'Подпись нарисована.',
    signatureStrokeTooShort: 'Нарисуйте более длинную линию или введите имя.',
    signatureTypedRequired: 'Введите имя, прежде чем использовать его.',
    signatureImageRequired: 'Выберите изображение, прежде чем использовать его.',
    signatureCanvasUnavailable: 'Этот браузер не может нарисовать подпись здесь. Введите имя.',
    signatureSaving: 'Сохранение подписи…',
    signatureStored: 'Подпись сохранена.',
    signatureStoreFailed: () => 'Подпись не сохранена.',
    signatureUploadRefused: () => 'Изображение не удалось использовать.',
    signatureNotAnImage: (name) => `${name} не является изображением. Выберите файл изображения.`,
    signatureRequired: 'Обязательно.',
  },
  zh: {
    mediaTitle: (kind, name) => `${titleNoun(kind, 'zh')}：${name}`,
    mediaIntro: (kind, name) =>
      kind === 'file' ? `为${name}选择文件。` : `为${name}拍摄${introNoun(kind, 'zh')}。`,
    required: '必填。',
    requiredMarker: '（必填）',
    cancel: '取消',
    startLive: (kind) =>
      kind === 'image'
        ? '使用相机'
        : kind === 'audio'
          ? '使用麦克风'
          : kind === 'video'
            ? '使用相机和麦克风'
            : '使用文件',
    stopLive: (kind) => (kind === 'image' ? '停止相机' : kind === 'file' ? '停止' : '停止录制'),
    takePhoto: '拍照',
    switchCamera: '切换相机',
    startRecording: '开始录制',
    stopRecording: '停止录制',
    chooseFile: (kind) => `选择已有的${chosenNoun(kind, 'zh')}`,
    permissionExplanation: (_device, kind, _name) =>
      kind === 'video'
        ? '浏览器将请求使用相机和麦克风。在你开始录制之前不会录制任何内容。'
        : kind === 'audio'
          ? '浏览器将请求使用麦克风。在你开始录制之前不会录制任何内容。'
          : '浏览器将请求使用相机。在你拍照之前不会录制任何内容。',
    permissionDenied: (device, kind) =>
      kind === 'video'
        ? '此站点已阻止使用相机和麦克风。请在浏览器设置中允许两者，然后选择再次询问。'
        : device === 'camera'
          ? '此站点已阻止使用相机。请在浏览器设置中允许使用相机，然后选择再次询问。'
          : '此站点已阻止使用麦克风。请在浏览器设置中允许使用麦克风，然后选择再次询问。',
    permissionDismissed: (device, kind) =>
      kind === 'video'
        ? '相机和麦克风请求在答复前被关闭。选择再次询问可重试。'
        : device === 'camera'
          ? '相机请求在答复前被关闭。选择再次询问可重试。'
          : '麦克风请求在答复前被关闭。选择再次询问可重试。',
    deviceMissing: (device, kind) =>
      kind === 'video'
        ? '此设备上未找到相机或麦克风。请连接后选择再次询问。'
        : device === 'camera'
          ? '此设备上未找到相机。请连接相机后选择再次询问。'
          : '此设备上未找到麦克风。请连接麦克风后选择再次询问。',
    deviceBusy: (device, kind) =>
      kind === 'video'
        ? '相机和麦克风正被另一个应用使用。请关闭该应用后选择再次询问。'
        : device === 'camera'
          ? '相机正被另一个应用使用。请关闭该应用后选择再次询问。'
          : '麦克风正被另一个应用使用。请关闭该应用后选择再次询问。',
    insecure: '使用相机和麦克风需要安全页面。请通过 https 或 localhost 打开此页面。',
    unsupportedRecorder: (kind) => `此浏览器无法在此录制。请选择已有的${chosenNoun(kind, 'zh')}。`,
    deviceFailed: '相机或麦克风未能启动。请选择再次询问。',
    recorderStopped: '录制意外停止。请重试。',
    recorderFailedToStart: '录制无法开始。请重试。',
    cameraNotReady: '相机尚未就绪。请稍等片刻再拍照。',
    imageNotDrawn: '浏览器无法根据相机画面生成照片。请重试。',
    emptyCapture: '未捕获到任何内容。请重试。',
    askAgain: '再次询问',
    recordingState: (elapsed) => `录制中 · ${elapsed}`,
    recordedState: (elapsed) => `已录制 · ${elapsed}`,
    recordingStarted: '录制已开始。',
    recordingStopped: (elapsed) => `录制已于 ${elapsed} 停止。`,
    applyCapture: (kind) =>
      kind === 'image'
        ? '使用这张照片'
        : kind === 'audio'
          ? '使用这段录音'
          : kind === 'video'
            ? '使用这段视频'
            : '使用此文件',
    retake: (kind) =>
      kind === 'image'
        ? '重新拍照'
        : kind === 'audio'
          ? '重新录制'
          : kind === 'video'
            ? '录制另一段视频'
            : '选择其他文件',
    saving: '正在保存……',
    stored: () => '已保存。',
    openPreview: (kind) => `在新标签页中打开已捕获的${nounOf(kind, 'zh')}`,
    mediaPlayerLabel: (kind) =>
      kind === 'audio'
        ? '已捕获的音频预览'
        : kind === 'video'
          ? '已捕获的视频预览'
          : '已捕获的媒体预览',
    livePreview: (kind) => (kind === 'image' ? '相机实时画面' : '视频实时预览'),
    fileTypeRefused: (name, mediaType, accept) =>
      `${name}是${mediaTypeNameIn('zh', mediaType)}。此字段接受${pluralList('zh', accept)}。`,
    fileTooLarge: (name, size, limit) => `${name}为 ${size}。上限为 ${limit}。`,
    fileTooSmall: (name, size, limit) => `${name}为 ${size}。最小为 ${limit}。`,
    fileUnreadable: (name) => `${name}的类型此浏览器无法读取。请选择已知类型的文件。`,
    storeFailed: () => '文件未保存。',
    signatureTitle: '添加签名',
    signatureIntro: (name) => `为${name}签名。`,
    signatureModeLegend: '你想如何签名？',
    signatureModeDraw: '用鼠标或手指绘制',
    signatureModeType: '输入你的姓名',
    signatureModeUpload: '上传你的签名图片',
    signatureDrawHelp: '用鼠标、手指或触控笔在框内绘制签名。你也可以输入姓名或上传图片。',
    signatureTypedLabel: '输入你的全名',
    signatureTypedPlaceholder: '例如，Alex Morgan',
    signatureUploadLabel: '选择你的签名图片',
    signatureClear: '清除',
    signatureUndo: '撤销',
    signatureUse: '使用此签名',
    signatureEmpty: '请在上方绘制你的签名。',
    signatureDrawn: '已绘制签名。',
    signatureStrokeTooShort: '请画长一点的笔画，或改为输入姓名。',
    signatureTypedRequired: '使用前请先输入姓名。',
    signatureImageRequired: '使用前请先选择图片。',
    signatureCanvasUnavailable: '此浏览器无法在此绘制签名。请改为输入姓名。',
    signatureSaving: '正在保存签名……',
    signatureStored: '签名已保存。',
    signatureStoreFailed: () => '签名未保存。',
    signatureUploadRefused: () => '无法使用该图片。',
    signatureNotAnImage: (name) => `${name}不是图片。请选择图片文件。`,
    signatureRequired: '必填。',
  },
};

/** The heading noun a media panel shows before the field's name. */
function titleNoun(kind: CaptureMediaKind, locale: FormCopyLocale): string {
  switch (locale) {
    case 'en':
      return kind === 'image'
        ? 'Photo'
        : kind === 'audio'
          ? 'Audio recording'
          : kind === 'video'
            ? 'Video'
            : 'File';
    case 'es':
      return kind === 'image'
        ? 'Foto'
        : kind === 'audio'
          ? 'Grabación de audio'
          : kind === 'video'
            ? 'Vídeo'
            : 'Archivo';
    case 'pt':
      return kind === 'image'
        ? 'Fotografia'
        : kind === 'audio'
          ? 'Gravação de áudio'
          : kind === 'video'
            ? 'Vídeo'
            : 'Ficheiro';
    case 'fr':
      return kind === 'image'
        ? 'Photo'
        : kind === 'audio'
          ? 'Enregistrement audio'
          : kind === 'video'
            ? 'Vidéo'
            : 'Fichier';
    case 'ar':
      return kind === 'image'
        ? 'صورة'
        : kind === 'audio'
          ? 'تسجيل صوتي'
          : kind === 'video'
            ? 'فيديو'
            : 'ملف';
    case 'de':
      return kind === 'image'
        ? 'Foto'
        : kind === 'audio'
          ? 'Audioaufnahme'
          : kind === 'video'
            ? 'Video'
            : 'Datei';
    case 'it':
      return kind === 'image'
        ? 'Foto'
        : kind === 'audio'
          ? 'Registrazione audio'
          : kind === 'video'
            ? 'Video'
            : 'File';
    case 'ru':
      return kind === 'image'
        ? 'Фото'
        : kind === 'audio'
          ? 'Аудиозапись'
          : kind === 'video'
            ? 'Видео'
            : 'Файл';
    case 'zh':
      return kind === 'image'
        ? '照片'
        : kind === 'audio'
          ? '录音'
          : kind === 'video'
            ? '视频'
            : '文件';
  }
}

/** The noun an introduction sentence names, with its article where the language writes one. */
function introNoun(kind: CaptureMediaKind, locale: FormCopyLocale): string {
  switch (locale) {
    case 'en':
      return kind === 'image'
        ? 'a photo'
        : kind === 'audio'
          ? 'an audio recording'
          : kind === 'video'
            ? 'a video'
            : 'a file';
    case 'es':
      return kind === 'image'
        ? 'una foto'
        : kind === 'audio'
          ? 'una grabación de audio'
          : kind === 'video'
            ? 'un vídeo'
            : 'un archivo';
    case 'pt':
      return kind === 'image'
        ? 'uma fotografia'
        : kind === 'audio'
          ? 'uma gravação de áudio'
          : kind === 'video'
            ? 'um vídeo'
            : 'um ficheiro';
    case 'fr':
      return kind === 'image'
        ? 'une photo'
        : kind === 'audio'
          ? 'un enregistrement audio'
          : kind === 'video'
            ? 'une vidéo'
            : 'un fichier';
    case 'ar':
      return kind === 'image'
        ? 'صورة'
        : kind === 'audio'
          ? 'تسجيلًا صوتيًا'
          : kind === 'video'
            ? 'فيديو'
            : 'ملفًا';
    case 'de':
      return kind === 'image'
        ? 'ein Foto'
        : kind === 'audio'
          ? 'eine Audioaufnahme'
          : kind === 'video'
            ? 'ein Video'
            : 'eine Datei';
    case 'it':
      return kind === 'image'
        ? 'una foto'
        : kind === 'audio'
          ? 'una registrazione audio'
          : kind === 'video'
            ? 'un video'
            : 'un file';
    case 'ru':
      return kind === 'image'
        ? 'фото'
        : kind === 'audio'
          ? 'аудиозапись'
          : kind === 'video'
            ? 'видео'
            : 'файл';
    case 'zh':
      return kind === 'image'
        ? '照片'
        : kind === 'audio'
          ? '录音'
          : kind === 'video'
            ? '视频'
            : '文件';
  }
}

/** The noun a button names when it offers a file the reader already has. */
function chosenNoun(kind: CaptureMediaKind, locale: FormCopyLocale): string {
  switch (locale) {
    case 'en':
      return kind === 'image'
        ? 'a photo'
        : kind === 'audio'
          ? 'an audio recording'
          : kind === 'video'
            ? 'a video'
            : 'a file';
    case 'es':
      return kind === 'image'
        ? 'una foto'
        : kind === 'audio'
          ? 'una grabación de audio'
          : kind === 'video'
            ? 'un vídeo'
            : 'un archivo';
    case 'pt':
      return kind === 'image'
        ? 'uma fotografia'
        : kind === 'audio'
          ? 'uma gravação de áudio'
          : kind === 'video'
            ? 'um vídeo'
            : 'um ficheiro';
    case 'fr':
      return kind === 'image'
        ? 'une photo'
        : kind === 'audio'
          ? 'un enregistrement audio'
          : kind === 'video'
            ? 'une vidéo'
            : 'un fichier';
    case 'ar':
      return kind === 'image'
        ? 'صورة'
        : kind === 'audio'
          ? 'تسجيلًا صوتيًا'
          : kind === 'video'
            ? 'فيديو'
            : 'ملفًا';
    case 'de':
      return kind === 'image'
        ? 'ein Foto'
        : kind === 'audio'
          ? 'eine Audioaufnahme'
          : kind === 'video'
            ? 'ein Video'
            : 'eine Datei';
    case 'it':
      return kind === 'image'
        ? 'una foto'
        : kind === 'audio'
          ? 'una registrazione audio'
          : kind === 'video'
            ? 'un video'
            : 'un file';
    case 'ru':
      return kind === 'image'
        ? 'фото'
        : kind === 'audio'
          ? 'аудиозапись'
          : kind === 'video'
            ? 'видео'
            : 'файл';
    case 'zh':
      return kind === 'image'
        ? '照片'
        : kind === 'audio'
          ? '录音'
          : kind === 'video'
            ? '视频'
            : '文件';
  }
}

/** The noun a preview sentence names, without an article. */
function nounOf(kind: CaptureMediaKind, locale: FormCopyLocale): string {
  switch (locale) {
    case 'en':
      return kind === 'image'
        ? 'photo'
        : kind === 'audio'
          ? 'audio recording'
          : kind === 'video'
            ? 'video'
            : 'file';
    case 'es':
      return kind === 'image'
        ? 'la foto'
        : kind === 'audio'
          ? 'la grabación de audio'
          : kind === 'video'
            ? 'el vídeo'
            : 'el archivo';
    case 'pt':
      return kind === 'image'
        ? 'a fotografia'
        : kind === 'audio'
          ? 'a gravação de áudio'
          : kind === 'video'
            ? 'o vídeo'
            : 'o ficheiro';
    case 'fr':
      return kind === 'image'
        ? 'la photo'
        : kind === 'audio'
          ? "l'enregistrement audio"
          : kind === 'video'
            ? 'la vidéo'
            : 'le fichier';
    case 'ar':
      return kind === 'image'
        ? 'الصورة'
        : kind === 'audio'
          ? 'التسجيل الصوتي'
          : kind === 'video'
            ? 'الفيديو'
            : 'الملف';
    case 'de':
      return kind === 'image'
        ? 'Foto'
        : kind === 'audio'
          ? 'Audioaufnahme'
          : kind === 'video'
            ? 'Video'
            : 'Datei';
    case 'it':
      return kind === 'image'
        ? 'la foto'
        : kind === 'audio'
          ? 'la registrazione audio'
          : kind === 'video'
            ? 'il video'
            : 'il file';
    case 'ru':
      return kind === 'image'
        ? 'фото'
        : kind === 'audio'
          ? 'аудиозапись'
          : kind === 'video'
            ? 'видео'
            : 'файл';
    case 'zh':
      return kind === 'image'
        ? '照片'
        : kind === 'audio'
          ? '录音'
          : kind === 'video'
            ? '视频'
            : '文件';
  }
}

/** The admitted media types as a list in the locale's own conjunction. */
function pluralList(locale: FormCopyLocale, accept: readonly string[]): string {
  return accept.map((entry) => mediaTypePluralIn(locale, entry)).join(mediaTypeSeparatorIn(locale));
}

/** The reference host's English, which a host may replace in whole or in part. */
export const DEFAULT_CAPTURE_MESSAGES: CaptureMessages = CAPTURE_CATALOGUE.en;

/** The capture catalogue for a locale, falling back to English for one it does not carry. */
export function captureMessages(
  locale: string | undefined,
  overrides?: PartialUndefined<CaptureMessages>,
): CaptureMessages {
  const base = CAPTURE_CATALOGUE[shippedLocale(locale) ?? 'en'];
  return mergeDefined(base, overrides);
}

/** The locale tags the capture catalogue carries, for the parity gate. */
export const CAPTURE_COPY_LOCALES: typeof FORM_COPY_LOCALES = FORM_COPY_LOCALES;
