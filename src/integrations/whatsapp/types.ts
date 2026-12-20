export type TemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
export type HeaderFormat = 'NONE' | 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';

export interface TemplateButton {
  type: string;
  text: string;
  url?: string | null;
  phoneNumber?: string | null;
}

/** Modèle tel que le connaît le fournisseur. `status` : APPROVED, PENDING, REJECTED, PAUSED, DISABLED. */
export interface RemoteTemplate {
  name: string;
  language: string;
  category: string;
  status: string;
  rejectedReason: string | null;
  bodyVariables: number;
  headerFormat: HeaderFormat;
  headerText: string | null;
  body: string;
  footer: string | null;
  buttons: TemplateButton[];
}

/** Modèle soumis à Meta : variables numérotées {{1}}, {{2}}…, avec un exemple pour chacune. */
export interface TemplateInput {
  name: string;
  language: string;
  category: string;
  body: string;
  bodyExamples: string[];
  headerFormat: HeaderFormat;
  headerText: string | null;
  headerExample: string | null;
  /** Document d'exemple déposé au préalable (en-tête DOCUMENT). */
  headerFileId: string | null;
  footer: string | null;
  buttons: (TemplateButton & { urlExample?: string })[];
}

export type TemplateReview = Pick<RemoteTemplate, 'status' | 'category' | 'rejectedReason'>;

export interface TemplateMessage {
  /** Nom de l'envoi chez le fournisseur, jamais montré au client. */
  title: string;
  to: string;
  template: { name: string; language: string };
  variables: string[];
  headerVariable: string | null;
  /** Fin de l'adresse du bouton, à la place de {{1}}. */
  urlVariable: string | null;
  fileId: string | null;
  /** Identifiant de notre envoi : évite les doublons et revient dans les webhooks. */
  reference: string;
}

export interface WhatsAppProvider {
  readonly code: string;
  account(): Promise<{ status: string; phone: string | null; name: string | null; quality: string | null }>;
  /** `null` : le fournisseur ne conserve pas de liste (simulation). */
  listTemplates(): Promise<RemoteTemplate[] | null>;
  createTemplate(input: TemplateInput): Promise<TemplateReview>;
  updateTemplate(input: TemplateInput): Promise<TemplateReview>;
  uploadFile(file: { filename: string; content: Buffer; mimeType: string }): Promise<string>;
  send(message: TemplateMessage): Promise<{ providerMessageId: string }>;
  listWebhooks(): Promise<{ id: string; url: string; isActive: boolean }[]>;
  createWebhook(url: string, events: string[]): Promise<{ id: string; secret: string }>;
  enableWebhook(id: string, events: string[]): Promise<void>;
  deleteWebhook(id: string): Promise<void>;
}
