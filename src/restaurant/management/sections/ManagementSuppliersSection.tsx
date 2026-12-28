import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Pencil,
  Plus,
  RefreshCw,
  Truck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../../../services/api';
import { useToast } from '../../../components/Toast';
import {
  formatDateFr,
  formatFcfa,
  getPaymentMethodLabel,
  getRoleLabel,
  parseIntInput,
  parseSignedIntInput,
  preventDecimalKeyDown,
} from '../../../utils/format';
import type {
  CustomerCreditTransaction,
  CustomerProfile,
  PayrollEntry,
  Role,
  Supplier,
  SupplierPayment,
  TreasuryAccount,
} from '../../../types';
import {
  PAYMENT_METHOD_OPTIONS,
  inferPaymentMethodFromWallet,
  type ManagementSectionKey,
} from '../managementTypes';

export interface UnpaidPoRow {
  id: string;
  poNumber: string;
  supplierId: string | null;
  supplierName: string;
  totalCostXof: number;
  paidAmountXof: number;
  remainingXof: number;
  dueDate: string | null;
  receivedAt: string | null;
}

export interface StaffCompensationRow {
  id: string;
  userId: string;
  fullName: string;
  role: Role;
  status: string;
  employmentType: 'MONTHLY' | 'SALARIED' | 'HOURLY' | 'HYBRID';
  baseSalaryXof: number;
  hourlyRateXof: number;
  defaultBonusXof: number;
}

export function ManagementSuppliersSection({
  suppliers,
  supplierPayments,
  unpaidPurchaseOrders,
  totalPayablesXof,
  accounts,
  canWriteFinance,
  canWriteStocks,
  onReload,
  onNavigate,
}: {
  suppliers: Supplier[];
  supplierPayments: SupplierPayment[];
  unpaidPurchaseOrders: UnpaidPoRow[];
  totalPayablesXof: number;
  accounts: TreasuryAccount[];
  canWriteFinance: boolean;
  canWriteStocks: boolean;
  onReload: () => void;
  onNavigate: (sec: ManagementSectionKey) => void;
}) {
  const { notify } = useToast();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.active), [suppliers]);
  const [showArchivedSuppliers, setShowArchivedSuppliers] = useState(false);
  const displayedSuppliers = showArchivedSuppliers ? suppliers : activeSuppliers;

  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    contactName: '',
    phone: '',
    email: '',
    address: '',
    taxId: '',
    category: 'ALIMENTAIRE',
    paymentTermsDays: 15,
    notes: '',
  });
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [payTarget, setPayTarget] = useState<UnpaidPoRow | null>(null);
  const [payForm, setPayForm] = useState({
    amountXof: 0,
    treasuryAccountId: activeAccounts[0]?.id || '',
    paymentMethod: inferPaymentMethodFromWallet(activeAccounts[0]),
    reference: '',
    notes: '',
  });
  const [showDirectPay, setShowDirectPay] = useState(false);
  const [directPayForm, setDirectPayForm] = useState({
    supplierId: activeSuppliers[0]?.id || '',
    amountXof: 10000,
    treasuryAccountId: activeAccounts[0]?.id || '',
    paymentMethod: inferPaymentMethodFromWallet(activeAccounts[0]),
    reference: '',
    notes: '',
  });

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/suppliers', {
        method: 'POST',
        body: JSON.stringify(supForm),
      });
      notify('Fournisseur ajouté au répertoire.', 'success');
      setShowAddSupplier(false);
      setSupForm({
        name: '',
        contactName: '',
        phone: '',
        email: '',
        address: '',
        taxId: '',
        category: 'ALIMENTAIRE',
        paymentTermsDays: 15,
        notes: '',
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création fournisseur.', 'error');
    }
  };

  const handleUpdateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSupplier) return;
    try {
      await apiFetch(`/api/restaurant/management/suppliers/${editingSupplier.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editingSupplier.name,
          contactName: editingSupplier.contactName,
          phone: editingSupplier.phone,
          email: editingSupplier.email,
          address: editingSupplier.address,
          taxId: editingSupplier.taxId,
          category: editingSupplier.category,
          paymentTermsDays: editingSupplier.paymentTermsDays,
          notes: editingSupplier.notes,
          active: editingSupplier.active,
        }),
      });
      notify('Fournisseur mis à jour.', 'success');
      setEditingSupplier(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur modification fournisseur.', 'error');
    }
  };

  const handlePayPo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await apiFetch('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        body: JSON.stringify({
          purchaseOrderId: payTarget.id,
          supplierId: payTarget.supplierId,
          supplierName: payTarget.supplierName,
          treasuryAccountId: payForm.treasuryAccountId || activeAccounts[0]?.id || null,
          paymentMethod: payForm.paymentMethod,
          amountXof: payForm.amountXof,
          reference: payForm.reference,
          notes: payForm.notes,
        }),
      });
      notify('Règlement fournisseur enregistré, trésorerie débitée et compte 401 apuré.', 'success');
      setPayTarget(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement fournisseur.', 'error');
    }
  };

  const handleDirectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: directPayForm.supplierId || null,
          treasuryAccountId: directPayForm.treasuryAccountId || activeAccounts[0]?.id || null,
          paymentMethod: directPayForm.paymentMethod,
          amountXof: directPayForm.amountXof,
          reference: directPayForm.reference,
          notes: directPayForm.notes,
        }),
      });
      notify('Règlement fournisseur enregistré et comptabilisé.', 'success');
      setShowDirectPay(false);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement fournisseur.', 'error');
    }
  };

  const canEditSuppliers = canWriteFinance || canWriteStocks;

  return (
    <div className="space-y-5" data-testid="mgmt-section-suppliers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Achats, fournisseurs & dettes (compte 401)
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Les réceptions de bons de commande créent une dette fournisseur et alimentent les stocks ; chaque règlement débite la trésorerie.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('stocks')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#1F6F5C] cursor-pointer"
          >
            <Truck className="w-3.5 h-3.5 text-[#1F6F5C] dark:text-[#56C0A6]" />
            <span>Bons de commande (Stocks)</span>
          </button>
          {canWriteFinance && activeSuppliers.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDirectPayForm((p) => {
                  const wallet =
                    activeAccounts.find((a) => a.id === p.treasuryAccountId) || activeAccounts[0];
                  return {
                    ...p,
                    supplierId: activeSuppliers.some((s) => s.id === p.supplierId)
                      ? p.supplierId
                      : activeSuppliers[0]?.id || '',
                    treasuryAccountId: wallet?.id || '',
                    paymentMethod: p.treasuryAccountId
                      ? p.paymentMethod
                      : inferPaymentMethodFromWallet(wallet),
                  };
                });
                setShowDirectPay((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1D2623] dark:bg-[#27332F] text-white text-xs font-semibold cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Règlement direct</span>
            </button>
          )}
          {canEditSuppliers && (
            <button
              type="button"
              onClick={() => setShowAddSupplier((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1F6F5C] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouveau fournisseur</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Fournisseurs actifs</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {activeSuppliers.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Bons réceptionnés à régler</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {unpaidPurchaseOrders.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Encours total à payer</p>
          <p className="mt-1 text-xl font-bold text-[#C24B4B] tabular-nums">
            {formatFcfa(totalPayablesXof)}
          </p>
        </div>
      </div>

      {showAddSupplier && canEditSuppliers && (
        <form
          onSubmit={(e) => void handleCreateSupplier(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Raison sociale
            <input
              required
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
              placeholder="Ex. Sodiprix / Marché Adjamé"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Contact
            <input
              value={supForm.contactName}
              onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Téléphone
            <input
              value={supForm.phone}
              onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Email
            <input
              type="email"
              value={supForm.email}
              onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <input
              value={supForm.category}
              onChange={(e) => setSupForm({ ...supForm, category: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Délai (jours)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={365}
              value={supForm.paymentTermsDays}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setSupForm({
                  ...supForm,
                  paymentTermsDays: parseIntInput(e.target.value, 0, 0, 365),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            NCC / ID fiscal
            <input
              value={supForm.taxId}
              onChange={(e) => setSupForm({ ...supForm, taxId: e.target.value })}
              placeholder="Optionnel"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Adresse
            <input
              value={supForm.address}
              onChange={(e) => setSupForm({ ...supForm, address: e.target.value })}
              placeholder="Zone / Ville"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="sm:col-span-2 lg:col-span-3 text-xs font-semibold text-[var(--rm-ink)]">
            Notes internes
            <input
              value={supForm.notes}
              onChange={(e) => setSupForm({ ...supForm, notes: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowAddSupplier(false)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#1F6F5C] text-white text-xs font-semibold cursor-pointer"
            >
              Créer fournisseur
            </button>
          </div>
        </form>
      )}

      {editingSupplier && canEditSuppliers && (
        <form
          onSubmit={(e) => void handleUpdateSupplier(e)}
          className="rounded-xl border border-[#1F6F5C]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Raison sociale
            <input
              required
              minLength={2}
              value={editingSupplier.name}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, name: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Contact
            <input
              value={editingSupplier.contactName}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, contactName: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Téléphone
            <input
              value={editingSupplier.phone}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, phone: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Email
            <input
              type="email"
              value={editingSupplier.email}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, email: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <input
              value={editingSupplier.category}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, category: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Délai (jours)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={365}
              value={editingSupplier.paymentTermsDays}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setEditingSupplier({
                  ...editingSupplier,
                  paymentTermsDays: parseIntInput(e.target.value, 0, 0, 365),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Adresse
            <input
              value={editingSupplier.address}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, address: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            NCC / ID fiscal
            <input
              value={editingSupplier.taxId}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, taxId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Notes
            <input
              value={editingSupplier.notes}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, notes: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] pb-2">
            <input
              type="checkbox"
              checked={editingSupplier.active}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, active: e.target.checked })
              }
              className="w-4 h-4 accent-[#1F6F5C]"
            />
            <span>Fournisseur actif</span>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingSupplier(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#2E8A73] text-white text-xs font-semibold cursor-pointer"
            >
              Enregistrer
            </button>
          </div>
        </form>
      )}

      {showDirectPay && canWriteFinance && (
        <form
          onSubmit={(e) => void handleDirectPayment(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Fournisseur
            <select
              required
              value={directPayForm.supplierId}
              onChange={(e) => setDirectPayForm({ ...directPayForm, supplierId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              value={directPayForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setDirectPayForm({
                  ...directPayForm,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte débité
            <select
              value={directPayForm.treasuryAccountId}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setDirectPayForm({
                  ...directPayForm,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={directPayForm.paymentMethod}
              onChange={(e) =>
                setDirectPayForm({ ...directPayForm, paymentMethod: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence / Note
            <input
              value={directPayForm.notes}
              onChange={(e) => setDirectPayForm({ ...directPayForm, notes: e.target.value })}
              placeholder="Acompte ou solde"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#2E8A73] text-white text-xs font-semibold cursor-pointer"
          >
            Régler
          </button>
        </form>
      )}

      {payTarget && canWriteFinance && (
        <form
          onSubmit={(e) => void handlePayPo(e)}
          className="rounded-xl border border-[#2E8A73]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              Règlement bon de commande
            </p>
            <p className="text-xs font-bold text-[var(--rm-ink)]">
              {payTarget.poNumber} · {payTarget.supplierName}
            </p>
            <p className="text-[11px] text-[#C24B4B] tabular-nums">
              Reste dû : {formatFcfa(payTarget.remainingXof)}
            </p>
          </div>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant versé (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              max={payTarget.remainingXof}
              value={payForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setPayForm({
                  ...payForm,
                  amountXof: parseIntInput(
                    e.target.value,
                    0,
                    0,
                    payTarget.remainingXof,
                  ),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte trésorerie
            <select
              value={payForm.treasuryAccountId}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setPayForm({
                  ...payForm,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={payForm.paymentMethod}
              onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence virement / reçu
            <input
              value={payForm.reference}
              onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPayTarget(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#2E8A73] text-white text-xs font-semibold cursor-pointer"
            >
              Valider
            </button>
          </div>
        </form>
      )}

      {/* Unpaid received POs */}
      {unpaidPurchaseOrders.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Réceptions de stock en attente de règlement ({unpaidPurchaseOrders.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">N° Bon</th>
                  <th className="px-4 py-2.5">Fournisseur</th>
                  <th className="px-4 py-2.5">Échéance</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Payé</th>
                  <th className="px-4 py-2.5 text-right">Reste dû</th>
                  {canWriteFinance && <th className="px-4 py-2.5 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {unpaidPurchaseOrders.map((po) => (
                  <tr key={po.id}>
                    <td className="px-4 py-2.5 font-mono font-bold text-[var(--rm-ink)]">
                      {po.poNumber}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[var(--rm-ink)]">
                      {po.supplierName}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {po.dueDate ? formatDateFr(po.dueDate) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(po.totalCostXof)}</td>
                    <td className="px-4 py-2.5 text-right text-[#2E8A73] dark:text-[#56C0A6]">
                      {formatFcfa(po.paidAmountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[#C24B4B]">
                      {formatFcfa(po.remainingXof)}
                    </td>
                    {canWriteFinance && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            const defaultWallet = activeAccounts[0];
                            setPayTarget(po);
                            setPayForm({
                              amountXof: po.remainingXof,
                              treasuryAccountId: defaultWallet?.id || '',
                              paymentMethod: inferPaymentMethodFromWallet(defaultWallet),
                              reference: '',
                              notes: '',
                            });
                          }}
                          className="px-3 py-1 rounded-md bg-[#2E8A73] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Régler
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Suppliers directory */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[var(--rm-ink)]">
            Répertoire fournisseurs ({displayedSuppliers.length})
          </span>
          {suppliers.some((s) => !s.active) && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--rm-ink-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedSuppliers}
                onChange={(e) => setShowArchivedSuppliers(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#1F6F5C]"
              />
              <span>Afficher les archivés</span>
            </label>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Fournisseur</th>
                <th className="px-4 py-2.5">Catégorie</th>
                <th className="px-4 py-2.5">Contact</th>
                <th className="px-4 py-2.5 text-right">Délai</th>
                <th className="px-4 py-2.5 text-right">Facturé</th>
                <th className="px-4 py-2.5 text-right">Solde dû</th>
                {canEditSuppliers && <th className="px-4 py-2.5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {displayedSuppliers.length === 0 ? (
                <tr>
                  <td colSpan={canEditSuppliers ? 7 : 6} className="px-4 py-6 text-center text-[var(--rm-ink-muted)]">
                    Aucun fournisseur enregistré.
                  </td>
                </tr>
              ) : (
                displayedSuppliers.map((s) => (
                  <tr key={s.id} className={!s.active ? 'opacity-60' : undefined}>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">
                      {s.name}
                      {!s.active && (
                        <span className="ml-2 text-[10px] font-mono text-[var(--rm-ink-muted)]">
                          (Archivé)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{s.category}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {[s.contactName, s.phone].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">{s.paymentTermsDays} j</td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(s.totalBilledXof)}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        s.balanceDueXof > 0 ? 'text-[#C24B4B]' : 'text-[#2E8A73] dark:text-[#56C0A6]'
                      }`}
                    >
                      {formatFcfa(s.balanceDueXof)}
                    </td>
                    {canEditSuppliers && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setEditingSupplier(s)}
                          className="inline-flex items-center text-[var(--rm-ink-muted)] hover:text-[#1F6F5C] cursor-pointer"
                          aria-label={`Modifier ${s.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Supplier payments history */}
      {supplierPayments.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Historique des règlements fournisseurs ({supplierPayments.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Fournisseur</th>
                  <th className="px-4 py-2.5">Bon lié</th>
                  <th className="px-4 py-2.5">Compte / Mode</th>
                  <th className="px-4 py-2.5 text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {supplierPayments.slice(0, 20).map((sp) => (
                  <tr key={sp.id}>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{formatDateFr(sp.paidAt)}</td>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">{sp.supplierName}</td>
                    <td className="px-4 py-2.5 font-mono text-[var(--rm-ink-muted)]">{sp.poNumber || 'Direct'}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {sp.accountLabel
                        ? `${sp.accountLabel} (${getPaymentMethodLabel(sp.paymentMethod)})`
                        : getPaymentMethodLabel(sp.paymentMethod)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[var(--rm-ink)]">{formatFcfa(sp.amountXof)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

