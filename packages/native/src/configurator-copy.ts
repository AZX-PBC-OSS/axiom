import type { FormBlocker } from '@azx-pbc/axiom-runtime';
import { hostCopyLocale } from './locale.js';
import type { HostCopyLocale } from './locale.js';

/**
 * The host's own words for the confirmation surface, in every locale the form copy carries.
 *
 * The panel's other words belong to the document: an alternative's label, a failing rule's
 * sentence and a field's name all arrive through the artifact's message catalogue. What no
 * document can state is the frame around them ("Why this needs confirming", "Writes",
 * "Cancel"), so this table carries it rather than the renderer's `HostCopy`, which answers the
 * questions a *form* asks. It is keyed by the same nine locales and resolved through the same tag
 * resolver, so the panel reads the entry for the `locale` it was handed and a Spanish document
 * never paints English chrome.
 *
 * A blocker's own sentence comes from the artifact when it declares one; these are the words for
 * the arms where it declares none, chosen so a reader learns what to change rather than which
 * internal check failed.
 */
export interface NativeConfiguratorCopy {
  /** The label above the readiness summary. */
  readonly verdict: string;
  readonly ready: string;
  readonly blocked: string;
  readonly undetermined: string;
  /** The label above the reasons a submission is refused. */
  readonly whyBlocked: string;
  /** Stated when nothing blocks a submission. */
  readonly nothingBlocks: string;
  /** The label above the alternatives that clear a failure. */
  readonly alternatives: string;
  /** The confirmation panel's heading. */
  readonly confirmTitle: string;
  /** The label above the reason the change set needs confirming. */
  readonly reason: string;
  /** The label above what applying the change set would move. */
  readonly effect: string;
  /** The label above the answers the change set writes. */
  readonly writes: string;
  /** The prefix of a computed value the change set moves. */
  readonly recompute: string;
  /** The prefix of a blocker the change set adds. */
  readonly adds: string;
  /** The prefix of a blocker the change set clears. */
  readonly clears: string;
  /** A check the server decides, so this device states an open question. */
  readonly pendingServer: string;
  /** A check this device could not decide from the record it holds. */
  readonly pendingDevice: string;
  /** Accept the staged write as it stands. */
  readonly keep: string;
  /** Apply the alternative the panel is showing. */
  readonly apply: string;
  /** Close the confirmation, committing nothing. */
  readonly cancel: string;
  /** Stated when the change set moves no value and clears nothing. */
  readonly noChange: string;
  /**
   * A change set the session refused.
   *
   * The refusal's code is a diagnostic, not prose: it names `ACCESS_DENIED` or
   * `PROPOSAL_SUPERSEDED` to a host inspecting the outcome, and reading it aloud states
   * nothing they can act on. The panel therefore states the one thing a reader can act on, which
   * is that nothing was saved and the record should be reloaded.
   */
  readonly refused: () => string;
  /** The host's word for each blocker arm, used where the artifact states no sentence. */
  readonly blocker: Readonly<Record<FormBlocker['kind'], string>>;
}

/** One locale's words for the confirmation surface. */
const CONFIGURATOR_COPY: Readonly<Record<HostCopyLocale, NativeConfiguratorCopy>> = {
  en: {
    verdict: 'Readiness',
    ready: 'Ready to submit',
    blocked: 'Cannot be submitted',
    undetermined: 'Waiting on a check this device cannot decide',
    whyBlocked: 'Why this cannot be submitted yet',
    nothingBlocks: 'Nothing blocks a submission.',
    alternatives: 'Suggested alternatives',
    confirmTitle: 'Confirm this change',
    reason: 'Why this needs confirming',
    effect: 'What committing this would change',
    writes: 'Writes',
    recompute: 'Recomputes',
    adds: 'Adds',
    clears: 'Clears',
    pendingServer: 'the server decides this check',
    pendingDevice: 'this device cannot decide this check yet',
    keep: 'Keep this answer',
    apply: 'Apply this change',
    cancel: 'Cancel',
    noChange: 'Nothing in the record changes.',
    refused: () =>
      'The session refused this change, so nothing was saved. Reload the record, then try again.',
    blocker: {
      rule: 'A check fails',
      required: 'A required answer is missing',
      gate: 'A check stops this form',
      cardinality: 'The row count is outside the allowed range',
      scale: 'A reading is outside its scale',
      media: 'A file does not meet its constraint',
      rowCount: 'A table needs a different number of rows',
      invalidOption: 'A chosen value is not offered',
      unavailableOption: 'A chosen option is unavailable',
      screen: 'A screen blocks the submission',
    },
  },
  es: {
    verdict: 'Preparación',
    ready: 'Listo para enviar',
    blocked: 'No se puede enviar',
    undetermined: 'Pendiente de una comprobación que este dispositivo no puede resolver',
    whyBlocked: 'Por qué aún no se puede enviar',
    nothingBlocks: 'Nada impide el envío.',
    alternatives: 'Alternativas sugeridas',
    confirmTitle: 'Confirma este cambio',
    reason: 'Por qué hay que confirmarlo',
    effect: 'Qué cambiaría al aplicarlo',
    writes: 'Escribe',
    recompute: 'Recalcula',
    adds: 'Añade',
    clears: 'Resuelve',
    pendingServer: 'el servidor decide esta comprobación',
    pendingDevice: 'este dispositivo aún no puede decidir esta comprobación',
    keep: 'Mantener esta respuesta',
    apply: 'Aplicar este cambio',
    cancel: 'Cancelar',
    noChange: 'Nada cambia en el registro.',
    refused: () =>
      'La sesión rechazó este cambio, así que no se guardó nada. Vuelve a cargar el registro e inténtalo de nuevo.',
    blocker: {
      rule: 'Una comprobación falla',
      required: 'Falta una respuesta obligatoria',
      gate: 'Una comprobación detiene este formulario',
      cardinality: 'El número de filas está fuera del rango permitido',
      scale: 'Una lectura está fuera de su escala',
      media: 'Un archivo no cumple su restricción',
      rowCount: 'Una tabla necesita un número distinto de filas',
      invalidOption: 'Un valor elegido no se ofrece',
      unavailableOption: 'Una opción elegida no está disponible',
      screen: 'Una pantalla bloquea el envío',
    },
  },
  pt: {
    verdict: 'Preparação',
    ready: 'Pronto para enviar',
    blocked: 'Não pode ser enviado',
    undetermined: 'À espera de uma verificação que este dispositivo não consegue decidir',
    whyBlocked: 'Porque ainda não pode ser enviado',
    nothingBlocks: 'Nada impede o envio.',
    alternatives: 'Alternativas sugeridas',
    confirmTitle: 'Confirmar esta alteração',
    reason: 'Porque precisa de confirmação',
    effect: 'O que mudaria ao aplicar',
    writes: 'Escreve',
    recompute: 'Recalcula',
    adds: 'Acrescenta',
    clears: 'Resolve',
    pendingServer: 'o servidor decide esta verificação',
    pendingDevice: 'este dispositivo ainda não consegue decidir esta verificação',
    keep: 'Manter esta resposta',
    apply: 'Aplicar esta alteração',
    cancel: 'Cancelar',
    noChange: 'Nada muda no registo.',
    refused: () =>
      'A sessão recusou esta alteração, por isso nada foi guardado. Recarrega o registo e tenta novamente.',
    blocker: {
      rule: 'Uma verificação falha',
      required: 'Falta uma resposta obrigatória',
      gate: 'Uma verificação bloqueia este formulário',
      cardinality: 'O número de linhas está fora do intervalo permitido',
      scale: 'Uma leitura está fora da sua escala',
      media: 'Um ficheiro não cumpre a sua restrição',
      rowCount: 'Uma tabela precisa de um número diferente de linhas',
      invalidOption: 'Um valor escolhido não é oferecido',
      unavailableOption: 'Uma opção escolhida não está disponível',
      screen: 'Um ecrã bloqueia o envio',
    },
  },
  fr: {
    verdict: 'Préparation',
    ready: 'Prêt à envoyer',
    blocked: "L'envoi est impossible",
    undetermined: 'En attente d\u2019un contrôle que cet appareil ne peut pas trancher',
    whyBlocked: "Pourquoi l'envoi est encore impossible",
    nothingBlocks: "Rien n'empêche l'envoi.",
    alternatives: 'Autres solutions proposées',
    confirmTitle: 'Confirmer cette modification',
    reason: 'Pourquoi cette confirmation',
    effect: 'Ce que son application changerait',
    writes: 'Écrit',
    recompute: 'Recalcule',
    adds: 'Ajoute',
    clears: 'Résout',
    pendingServer: 'le serveur décide de ce contrôle',
    pendingDevice: 'cet appareil ne peut pas encore trancher ce contrôle',
    keep: 'Conserver cette réponse',
    apply: 'Appliquer cette modification',
    cancel: 'Annuler',
    noChange: "Rien ne change dans l'enregistrement.",
    refused: () =>
      "La session a refusé cette modification, donc rien n'a été enregistré. Rechargez l'enregistrement, puis réessayez.",
    blocker: {
      rule: 'Un contrôle échoue',
      required: 'Une réponse obligatoire manque',
      gate: 'Un contrôle bloque ce formulaire',
      cardinality: 'Le nombre de lignes est hors de la plage autorisée',
      scale: 'Une mesure est hors de son échelle',
      media: 'Un fichier ne respecte pas sa contrainte',
      rowCount: 'Un tableau doit avoir un nombre de lignes différent',
      invalidOption: "Une valeur choisie n'est pas proposée",
      unavailableOption: "Une option choisie n'est pas disponible",
      screen: "Un écran bloque l'envoi",
    },
  },
  ar: {
    verdict: 'الجاهزية',
    ready: 'جاهز للإرسال',
    blocked: 'لا يمكن الإرسال',
    undetermined: 'بانتظار فحص لا يستطيع هذا الجهاز حسمه',
    whyBlocked: 'لماذا لا يمكن الإرسال بعد',
    nothingBlocks: 'لا شيء يمنع الإرسال.',
    alternatives: 'بدائل مقترحة',
    confirmTitle: 'تأكيد هذا التغيير',
    reason: 'لماذا يحتاج هذا التغيير إلى تأكيد',
    effect: 'ما سيتغير عند تطبيقه',
    writes: 'يكتب',
    recompute: 'يعيد حساب',
    adds: 'يضيف',
    clears: 'يحل',
    pendingServer: 'الخادم يحدد نتيجة هذا الفحص',
    pendingDevice: 'هذا الجهاز لا يستطيع تحديد نتيجة هذا الفحص بعد',
    keep: 'الإبقاء على هذه الإجابة',
    apply: 'تطبيق هذا التغيير',
    cancel: 'إلغاء',
    noChange: 'لا شيء يتغير في السجل.',
    refused: () => 'رفضت الجلسة هذا التغيير، لذا لم يُحفظ شيء. أعد تحميل السجل ثم حاول مرة أخرى.',
    blocker: {
      rule: 'فحص لا ينجح',
      required: 'إجابة مطلوبة ناقصة',
      gate: 'فحص يوقف هذا النموذج',
      cardinality: 'عدد الصفوف خارج النطاق المسموح',
      scale: 'قراءة خارج مقياسها',
      media: 'ملف لا يستوفي قيده',
      rowCount: 'جدول يحتاج إلى عدد مختلف من الصفوف',
      invalidOption: 'قيمة مختارة غير معروضة',
      unavailableOption: 'خيار مختار غير متاح',
      screen: 'شاشة تمنع الإرسال',
    },
  },
  de: {
    verdict: 'Bereitschaft',
    ready: 'Bereit zum Absenden',
    blocked: 'Kann nicht abgesendet werden',
    undetermined: 'Wartet auf eine Prüfung, die dieses Gerät nicht entscheiden kann',
    whyBlocked: 'Warum noch nicht abgesendet werden kann',
    nothingBlocks: 'Nichts hindert das Absenden.',
    alternatives: 'Vorgeschlagene Alternativen',
    confirmTitle: 'Diese Änderung bestätigen',
    reason: 'Warum das bestätigt werden muss',
    effect: 'Was das Übernehmen ändern würde',
    writes: 'Schreibt',
    recompute: 'Berechnet neu',
    adds: 'Ergänzt',
    clears: 'Löst auf',
    pendingServer: 'der Server entscheidet diese Prüfung',
    pendingDevice: 'dieses Gerät kann diese Prüfung noch nicht entscheiden',
    keep: 'Diese Antwort behalten',
    apply: 'Diese Änderung übernehmen',
    cancel: 'Abbrechen',
    noChange: 'Im Datensatz ändert sich nichts.',
    refused: () =>
      'Die Sitzung hat diese Änderung abgelehnt, daher wurde nichts gespeichert. Laden Sie den Datensatz neu und versuchen Sie es erneut.',
    blocker: {
      rule: 'Eine Prüfung schlägt fehl',
      required: 'Eine Pflichtantwort fehlt',
      gate: 'Eine Prüfung stoppt dieses Formular',
      cardinality: 'Die Zeilenzahl liegt außerhalb des erlaubten Bereichs',
      scale: 'Ein Messwert liegt außerhalb seiner Skala',
      media: 'Eine Datei erfüllt ihre Bedingung nicht',
      rowCount: 'Eine Tabelle braucht eine andere Zeilenzahl',
      invalidOption: 'Ein gewählter Wert wird nicht angeboten',
      unavailableOption: 'Eine gewählte Option ist nicht verfügbar',
      screen: 'Ein Bildschirm blockiert das Absenden',
    },
  },
  it: {
    verdict: 'Idoneità',
    ready: "Pronto per l'invio",
    blocked: 'Non può essere inviato',
    undetermined: 'In attesa di un controllo che questo dispositivo non può risolvere',
    whyBlocked: 'Perché non può ancora essere inviato',
    nothingBlocks: "Niente impedisce l'invio.",
    alternatives: 'Alternative suggerite',
    confirmTitle: 'Conferma questa modifica',
    reason: 'Perché serve una conferma',
    effect: 'Cosa cambierebbe applicandola',
    writes: 'Scrive',
    recompute: 'Ricalcola',
    adds: 'Aggiunge',
    clears: 'Risolve',
    pendingServer: 'il server decide questo controllo',
    pendingDevice: 'questo dispositivo non può ancora decidere questo controllo',
    keep: 'Mantieni questa risposta',
    apply: 'Applica questa modifica',
    cancel: 'Annulla',
    noChange: 'Nel record non cambia nulla.',
    refused: () =>
      'La sessione ha rifiutato questa modifica, quindi non è stato salvato nulla. Ricarica il record e riprova.',
    blocker: {
      rule: 'Un controllo fallisce',
      required: 'Manca una risposta obbligatoria',
      gate: 'Un controllo blocca questo modulo',
      cardinality: 'Il numero di righe è fuori dall\u2019intervallo consentito',
      scale: 'Una lettura è fuori dalla sua scala',
      media: 'Un file non rispetta il suo vincolo',
      rowCount: 'Una tabella richiede un numero di righe diverso',
      invalidOption: 'Un valore scelto non è offerto',
      unavailableOption: 'Un\u2019opzione scelta non è disponibile',
      screen: 'Una schermata blocca l\u2019invio',
    },
  },
  ru: {
    verdict: 'Готовность',
    ready: 'Готово к отправке',
    blocked: 'Отправка невозможна',
    undetermined: 'Ожидание проверки, которую это устройство не может решить',
    whyBlocked: 'Почему отправка пока невозможна',
    nothingBlocks: 'Отправке ничего не мешает.',
    alternatives: 'Предложенные варианты',
    confirmTitle: 'Подтвердите изменение',
    reason: 'Почему нужно подтверждение',
    effect: 'Что изменится после применения',
    writes: 'Записывает',
    recompute: 'Пересчитывает',
    adds: 'Добавляет',
    clears: 'Снимает',
    pendingServer: 'проверку решает сервер',
    pendingDevice: 'это устройство пока не может решить проверку',
    keep: 'Оставить этот ответ',
    apply: 'Применить изменение',
    cancel: 'Отмена',
    noChange: 'В записи ничего не меняется.',
    refused: () =>
      'Сеанс отклонил изменение, поэтому ничего не сохранено. Перезагрузите запись и повторите попытку.',
    blocker: {
      rule: 'Проверка не пройдена',
      required: 'Нет обязательного ответа',
      gate: 'Проверка останавливает эту форму',
      cardinality: 'Число строк вне допустимого диапазона',
      scale: 'Показание вне своей шкалы',
      media: 'Файл не соответствует ограничению',
      rowCount: 'Таблице нужно другое число строк',
      invalidOption: 'Выбранное значение не предлагается',
      unavailableOption: 'Выбранный вариант недоступен',
      screen: 'Экран блокирует отправку',
    },
  },
  zh: {
    verdict: '就绪状态',
    ready: '可以提交',
    blocked: '无法提交',
    undetermined: '正在等待本设备无法判定的检查',
    whyBlocked: '暂时无法提交的原因',
    nothingBlocks: '没有任何阻碍提交的问题。',
    alternatives: '建议的替代方案',
    confirmTitle: '确认此更改',
    reason: '为什么需要确认',
    effect: '应用后将更改的内容',
    writes: '写入',
    recompute: '重新计算',
    adds: '新增问题',
    clears: '解决问题',
    pendingServer: '此项检查由服务器决定',
    pendingDevice: '本设备暂时无法判定此项检查',
    keep: '保留此答案',
    apply: '应用此更改',
    cancel: '取消',
    noChange: '记录中没有变化。',
    refused: () => '会话拒绝了此更改，因此没有保存任何内容。请重新加载记录后重试。',
    blocker: {
      rule: '有检查未通过',
      required: '缺少必填答案',
      gate: '有检查阻止了此表单',
      cardinality: '行数超出允许范围',
      scale: '有读数超出其刻度',
      media: '有文件不符合其约束',
      rowCount: '表格需要不同的行数',
      invalidOption: '所选值未提供',
      unavailableOption: '所选选项不可用',
      screen: '有屏幕阻止了提交',
    },
  },
};

/** The confirmation surface's words for one locale, falling back to English for a tag none carry. */
export function configuratorCopy(locale: string | undefined): NativeConfiguratorCopy {
  return CONFIGURATOR_COPY[hostCopyLocale(locale ?? '') ?? 'en'];
}
