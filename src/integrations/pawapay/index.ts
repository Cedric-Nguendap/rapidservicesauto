import 'server-only';
import { getIntegration, IntegrationDisabledError } from '@/platform/integrations';

/**
 * Passerelle Mobile Money (PawaPay API v2). Le statut d'un dépôt n'est jamais déduit d'un callback :
 * l'application relit toujours le dépôt par `checkDeposit` avant de conclure.
 */
export type ProviderState = 'pending' | 'completed' | 'failed';

export interface ProviderCheck {
  found: boolean;
  state?: ProviderState;
  rawStatus?: string;
  amount?: string;
  currency?: string;
  failureCode?: string;
  failureMessage?: string;
  providerTransactionId?: string;
}

export interface InitiateResult {
  outcome: 'accepted' | 'rejected' | 'duplicate';
  failureCode?: string;
  failureMessage?: string;
}

export interface MobileMoneyOperator {
  code: string;
  name: string;
  status: 'OPERATIONAL' | 'DELAYED' | 'CLOSED';
  minAmount: string | null;
  maxAmount: string | null;
}

export interface CheckHint { msisdn: string; amount: bigint }

export interface PaymentGateway {
  readonly code: 'pawapay' | 'fake';
  operators(country: string, currency: string): Promise<MobileMoneyOperator[]>;
  predictOperator(msisdn: string): Promise<string | null>;
  initiateDeposit(input: { depositId: string; amount: bigint; currency: string; msisdn: string; operator: string; reference: string }): Promise<InitiateResult>;
  checkDeposit(depositId: string, hint: CheckHint): Promise<ProviderCheck>;
  initiateRefund(input: { refundId: string; depositId: string; amount: bigint; currency: string; reference: string }): Promise<InitiateResult>;
  checkRefund(refundId: string, hint: CheckHint): Promise<ProviderCheck>;
}

const FINAL: Record<string, ProviderState> = { COMPLETED: 'completed', FAILED: 'failed' };
export const toState = (status: string | undefined): ProviderState => FINAL[status ?? ''] ?? 'pending';

/** Message visible par le client sur son téléphone : 4 à 22 caractères alphanumériques ou espaces. */
export const customerMessage = (reference: string) => `RSA ${reference.replace(/[^A-Za-z0-9 ]/g, ' ')}`.replace(/\s+/g, ' ').slice(0, 22).trim().padEnd(4, ' ');

interface FailureBody { status?: string; failureReason?: { failureCode?: string; failureMessage?: string } }
interface CheckBody {
  status?: 'FOUND' | 'NOT_FOUND';
  data?: { status?: string; amount?: string; currency?: string; providerTransactionId?: string; failureReason?: { failureCode?: string; failureMessage?: string } };
}
interface ActiveConf {
  countries?: {
    country: string;
    providers?: {
      provider: string; displayName?: string; nameDisplayedToCustomer?: string;
      currencies?: { currency: string; operationTypes?: Record<string, { status?: string; minAmount?: string; maxAmount?: string; minTransactionLimit?: string; maxTransactionLimit?: string }> }[];
    }[];
  }[];
}

export class PawapayGateway implements PaymentGateway {
  readonly code = 'pawapay';
  constructor(private readonly config: { baseUrl: string; token: string }, private readonly fetchFn: typeof fetch = fetch) {}

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: unknown }> {
    const response = await this.fetchFn(`${this.config.baseUrl.replace(/\/$/, '')}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.config.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    return { status: response.status, json: await response.json().catch(() => null) };
  }

  /** Une réponse 4xx avec motif est un refus métier ; 5xx ou réseau : issue inconnue, l'appelant revérifiera. */
  private initiation(status: number, json: unknown): InitiateResult {
    const body = (json ?? {}) as FailureBody;
    if (status >= 500 || !json) throw new Error(`PawaPay ${status} : ${body.failureReason?.failureCode ?? 'réponse inattendue'}`);
    if (body.status === 'ACCEPTED') return { outcome: 'accepted' };
    if (body.status === 'DUPLICATE_IGNORED') return { outcome: 'duplicate' };
    return { outcome: 'rejected', failureCode: body.failureReason?.failureCode ?? `HTTP_${status}`, failureMessage: body.failureReason?.failureMessage };
  }

  private check(status: number, json: unknown): ProviderCheck {
    if (status !== 200 || !json) throw new Error(`PawaPay ${status} lors de la vérification`);
    const body = json as CheckBody;
    if (body.status !== 'FOUND' || !body.data) return { found: false };
    const d = body.data;
    return {
      found: true, state: toState(d.status), rawStatus: d.status, amount: d.amount, currency: d.currency, providerTransactionId: d.providerTransactionId,
      failureCode: d.failureReason?.failureCode, failureMessage: d.failureReason?.failureMessage,
    };
  }

  async operators(country: string, currency: string): Promise<MobileMoneyOperator[]> {
    const { status, json } = await this.call('GET', `/v2/active-conf?country=${country}&operationType=DEPOSIT`);
    if (status !== 200) throw new Error(`PawaPay ${status} : configuration indisponible`);
    const conf = (json ?? {}) as ActiveConf;
    return (conf.countries ?? []).filter((c) => c.country === country).flatMap((c) => c.providers ?? []).flatMap((p) => {
      const deposit = p.currencies?.find((cur) => cur.currency === currency)?.operationTypes?.DEPOSIT;
      if (!deposit) return [];
      return [{
        code: p.provider, name: p.nameDisplayedToCustomer ?? p.displayName ?? p.provider, status: (deposit.status ?? 'OPERATIONAL') as MobileMoneyOperator['status'],
        minAmount: deposit.minAmount ?? deposit.minTransactionLimit ?? null, maxAmount: deposit.maxAmount ?? deposit.maxTransactionLimit ?? null,
      }];
    });
  }

  async predictOperator(msisdn: string): Promise<string | null> {
    const { status, json } = await this.call('POST', '/v2/predict-provider', { phoneNumber: msisdn });
    return status === 200 ? ((json as { provider?: string }).provider ?? null) : null;
  }

  async initiateDeposit(input: { depositId: string; amount: bigint; currency: string; msisdn: string; operator: string; reference: string }): Promise<InitiateResult> {
    const { status, json } = await this.call('POST', '/v2/deposits', {
      depositId: input.depositId, amount: input.amount.toString(), currency: input.currency,
      payer: { type: 'MMO', accountDetails: { provider: input.operator, phoneNumber: input.msisdn } },
      clientReferenceId: input.reference, customerMessage: customerMessage(input.reference), metadata: [{ reference: input.reference }],
    });
    return this.initiation(status, json);
  }

  async checkDeposit(depositId: string): Promise<ProviderCheck> {
    const { status, json } = await this.call('GET', `/v2/deposits/${depositId}`);
    return this.check(status, json);
  }

  async initiateRefund(input: { refundId: string; depositId: string; amount: bigint; currency: string; reference: string }): Promise<InitiateResult> {
    const { status, json } = await this.call('POST', '/v2/refunds', {
      refundId: input.refundId, depositId: input.depositId, amount: input.amount.toString(), currency: input.currency, clientReferenceId: input.reference,
    });
    return this.initiation(status, json);
  }

  async checkRefund(refundId: string): Promise<ProviderCheck> {
    const { status, json } = await this.call('GET', `/v2/refunds/${refundId}`);
    return this.check(status, json);
  }
}

/**
 * Passerelle de développement : reproduit les numéros de test du bac à sable PawaPay (Gabon).
 * Se termine par 048 : solde insuffisant ; 068 : échec ; 128 : reste en attente ; sinon : réussi.
 */
export class FakeGateway implements PaymentGateway {
  readonly code = 'fake';
  async operators(): Promise<MobileMoneyOperator[]> {
    return [
      { code: 'AIRTEL_GAB', name: 'Airtel Money', status: 'OPERATIONAL', minAmount: null, maxAmount: null },
      { code: 'MOOV_GAB', name: 'Moov Money', status: 'OPERATIONAL', minAmount: null, maxAmount: null },
    ];
  }
  async predictOperator(msisdn: string) {
    const prefix = msisdn.slice(3, 5);
    return ['74', '76', '77'].includes(prefix) ? 'AIRTEL_GAB' : ['60', '62', '65', '66'].includes(prefix) ? 'MOOV_GAB' : null;
  }
  async initiateDeposit(input: { msisdn: string }): Promise<InitiateResult> {
    return /^241\d{8}$/.test(input.msisdn) ? { outcome: 'accepted' } : { outcome: 'rejected', failureCode: 'INVALID_PHONE_NUMBER' };
  }
  async checkDeposit(_: string, hint: CheckHint): Promise<ProviderCheck> {
    const amount = hint.amount.toString();
    if (hint.msisdn.endsWith('048')) return { found: true, state: 'failed', rawStatus: 'FAILED', amount, currency: 'XAF', failureCode: 'INSUFFICIENT_BALANCE' };
    if (hint.msisdn.endsWith('068')) return { found: true, state: 'failed', rawStatus: 'FAILED', amount, currency: 'XAF', failureCode: 'UNSPECIFIED_FAILURE' };
    if (hint.msisdn.endsWith('128')) return { found: true, state: 'pending', rawStatus: 'PROCESSING', amount, currency: 'XAF' };
    return { found: true, state: 'completed', rawStatus: 'COMPLETED', amount, currency: 'XAF', providerTransactionId: `FAKE-${Date.now()}` };
  }
  async initiateRefund(): Promise<InitiateResult> {
    return { outcome: 'accepted' };
  }
  async checkRefund(_: string, hint: CheckHint): Promise<ProviderCheck> {
    return { found: true, state: 'completed', rawStatus: 'COMPLETED', amount: hint.amount.toString(), currency: 'XAF' };
  }
}

let override: PaymentGateway | undefined;
let cached: { signature: string; gateway: PaymentGateway } | undefined;
const fake = new FakeGateway();

/**
 * Passerelle configurée dans le back-office. `null` : paiement en ligne désactivé (production sans
 * configuration). Hors production sans configuration : passerelle simulée.
 */
export async function getPaymentGateway(): Promise<PaymentGateway | null> {
  if (override) return override;
  const config = await getIntegration('payment');
  if (config.driver !== 'pawapay') return config.driver === 'simulation' ? fake : null;
  const signature = JSON.stringify(config);
  if (cached?.signature !== signature) cached = { signature, gateway: new PawapayGateway({ baseUrl: config.baseUrl, token: config.token }) };
  return cached.gateway;
}

/** Passerelle obligatoire : erreur claire si le paiement en ligne n'est pas configuré. */
export async function requirePaymentGateway(): Promise<PaymentGateway> {
  const gateway = await getPaymentGateway();
  if (!gateway) throw new IntegrationDisabledError('Paiement Mobile Money non configuré (Paramètres › Intégrations).');
  return gateway;
}

/** Pour les tests : remplace la passerelle. */
export const setPaymentGatewayForTests = (gateway: PaymentGateway | undefined) => {
  override = gateway;
};
