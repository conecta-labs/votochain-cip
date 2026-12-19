import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiCopyButtonComponent,
  UiEmptyStateComponent,
  UiFormFieldComponent,
  UiIconComponent,
  UiKpiCardComponent,
  UiPageHeaderComponent,
  UiProgressComponent,
  UiSearchableSelectComponent,
  UiSkeletonComponent,
  UiTabItem,
  UiTableComponent,
  UiTableCellDirective,
  UiTableColumn,
  UiTableMobileCardDirective,
  UiTabsComponent,
} from '@conecta-labs/ui';
import { UiChartComponent, barChartOptions } from '@conecta-labs/ui/chart';
import { use } from 'echarts/core';
import { BarChart, GaugeChart, LineChart, PieChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { toAppError } from '../../core/errors/app-error';
import {
  AuditEvent,
  AuditEventType,
  AuditLogEntry,
  ELECTION_STATE,
  ELECTION_STATE_LABELS,
  SyncTransaction,
  ballotKindMeta,
} from '../../core/models/electoral.models';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';
import { AuditViewData, ElectoralViewService } from '../../shared/electoral-view.service';
import {
  formatDateTime,
  formatNumber,
  formatPercent,
  shortenHex,
} from '../../shared/utils/format';

// El entrypoint de gráficos del kit carga ECharts de forma perezosa; en el
// dev-server de Vite el registro del chunk dinámico puede quedar en otra
// instancia. Registramos el mismo set auditado de módulos en la app.
use([
  BarChart,
  GaugeChart,
  LineChart,
  PieChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

interface ResultRow {
  optionId: string;
  chartLabel: string;
  label: string;
  detail: string;
  votes: number;
  percentLabel: string;
  percent: number;
  isBlank: boolean;
  leading: boolean;
}

interface EventPresentation {
  label: string;
  variant: string;
  icon: string;
}

@Component({
  selector: 'app-audit-page',
  standalone: true,
  imports: [
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiChartComponent,
    UiCopyButtonComponent,
    UiEmptyStateComponent,
    UiFormFieldComponent,
    UiIconComponent,
    UiKpiCardComponent,
    UiPageHeaderComponent,
    UiProgressComponent,
    UiSearchableSelectComponent,
    UiSkeletonComponent,
    UiTableComponent,
    UiTableCellDirective,
    UiTableMobileCardDirective,
    UiTabsComponent,
    DemoModeBannerComponent,
  ],
  templateUrl: './audit.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuditPage implements OnInit {
  readonly runtime = inject(RuntimeConfigService);
  private readonly view = inject(ElectoralViewService);

  readonly data = signal<AuditViewData | null>(null);
  readonly loading = signal(true);
  readonly refreshing = signal(false);
  readonly error = signal<string | null>(null);
  readonly selectedElectionId = signal<string | null>(null);
  readonly activeBallotId = signal<string>('');

  readonly election = computed(() => this.data()?.election ?? null);
  readonly snapshot = computed(() => this.data()?.snapshot ?? null);
  readonly ballots = computed(() => this.data()?.election.ballots ?? []);
  readonly stateLabel = computed(() => {
    const state = this.snapshot()?.state;
    return state === undefined ? '—' : ELECTION_STATE_LABELS[state];
  });
  readonly stateColor = computed<'blue' | 'emerald' | 'amber' | 'slate'>(() => {
    switch (this.snapshot()?.state) {
      case ELECTION_STATE.OPEN:
        return 'emerald';
      case ELECTION_STATE.CLOSED:
        return 'slate';
      default:
        return 'amber';
    }
  });
  readonly participationLabel = computed(() => {
    const snap = this.snapshot();
    if (!snap) return '0%';
    const potential = snap.voterCount * snap.ballotCount;
    if (potential <= 0) return '0%';
    return formatPercent(snap.totalVotesCast, potential);
  });
  readonly participationSubtitle = computed(() => {
    const snap = this.snapshot();
    if (!snap || snap.voterCount <= 0 || snap.ballotCount <= 0) return 'Sin padrón o cédulas';
    const potential = snap.voterCount * snap.ballotCount;
    return `${formatNumber(snap.totalVotesCast)}/${formatNumber(potential)} marcas`;
  });
  readonly ballotsCastLabel = computed(() => formatNumber(this.snapshot()?.totalVotesCast ?? 0));
  readonly voterCountLabel = computed(() => formatNumber(this.snapshot()?.voterCount ?? 0));

  readonly ballotTabs = computed<UiTabItem<string>[]>(() =>
    this.ballots().map((ballot) => {
      const meta = ballotKindMeta(ballot.kind);
      return { id: ballot.id, label: meta.shortLabel, icon: meta.icon, title: ballot.title };
    }),
  );
  readonly activeBallot = computed(() => {
    const id = this.activeBallotId();
    return this.ballots().find((ballot) => ballot.id === id) ?? this.ballots()[0] ?? null;
  });
  readonly activeBallotMeta = computed(() => {
    const ballot = this.activeBallot();
    return ballot ? ballotKindMeta(ballot.kind) : null;
  });
  readonly activeResult = computed(() => {
    const ballot = this.activeBallot();
    const data = this.data();
    if (!ballot || !data) return null;
    return data.results.find((result) => result.ballotId === ballot.id) ?? null;
  });
  readonly resultRows = computed<ResultRow[]>(() => {
    const ballot = this.activeBallot();
    const result = this.activeResult();
    if (!ballot) return [];
    const counts = new Map((result?.options ?? []).map((item) => [item.optionId, item.votes]));
    const rows = [
      ...ballot.options.map((option) => ({
        optionId: option.id,
        chartLabel: `Lista ${option.number}`,
        label: `Lista N.° ${option.number} · ${option.name}`,
        detail: option.candidateName ?? 'Candidato por definir',
        votes: counts.get(option.id) ?? 0,
        isBlank: false,
      })),
      {
        optionId: 'blank',
        chartLabel: 'En blanco',
        label: 'Voto en blanco',
        detail: 'Sin preferencia · registrado como bytes32(0)',
        votes: counts.get('blank') ?? 0,
        isBlank: true,
      },
    ];
    const known = new Set(rows.map((row) => row.optionId));
    for (const extra of result?.options ?? []) {
      if (known.has(extra.optionId)) continue;
      rows.push({
        optionId: extra.optionId,
        chartLabel: 'Otra opción',
        label: `Opción no catalogada (${shortenHex(extra.optionId, 8, 6)})`,
        detail: 'El contrato devolvió un identificador que no está en los metadatos',
        votes: extra.votes,
        isBlank: false,
      });
    }
    const total = rows.reduce((sum, row) => sum + row.votes, 0);
    const maxVotes = Math.max(0, ...rows.map((row) => row.votes));
    return rows.map((row) => ({
      ...row,
      percentLabel: formatPercent(row.votes, total),
      percent: total > 0 ? Math.round((row.votes / total) * 100) : 0,
      leading: maxVotes > 0 && row.votes === maxVotes,
    }));
  });
  readonly activeTotalVotes = computed(() =>
    this.resultRows().reduce((sum, row) => sum + row.votes, 0),
  );
  readonly chartOptions = computed(() => {
    const rows = this.resultRows();
    return barChartOptions({
      categories: rows.map((row) => row.chartLabel),
      series: [{ name: 'Votos', data: rows.map((row) => row.votes) }],
      horizontal: true,
      showValueLabels: true,
      gradient: true,
      legend: false,
      formatValue: (value) => formatNumber(Number(value)),
    });
  });

  readonly eventColumns: UiTableColumn<AuditEvent>[] = [
    { key: 'eventType', header: 'Evento', sortable: true, minWidth: '210px' },
    { key: 'txHash', header: 'Transacción', minWidth: '230px' },
    { key: 'blockNumber', header: 'Bloque', align: 'right', width: '100px' },
    { key: 'logIndex', header: 'logIndex', align: 'right', width: '100px' },
    { key: 'timestamp', header: 'Fecha', sortable: true, minWidth: '160px' },
  ];
  readonly syncColumns: UiTableColumn<SyncTransaction>[] = [
    { key: 'kind', header: 'Operación', sortable: true, minWidth: '150px' },
    { key: 'summary', header: 'Detalle', minWidth: '240px' },
    { key: 'status', header: 'Estado', width: '130px' },
    { key: 'txHash', header: 'Transacción', minWidth: '190px' },
    { key: 'createdAt', header: 'Creada', minWidth: '160px' },
  ];
  readonly auditLogColumns: UiTableColumn<AuditLogEntry>[] = [
    { key: 'createdAt', header: 'Fecha', sortable: true, minWidth: '160px' },
    { key: 'action', header: 'Acción', sortable: true, minWidth: '200px' },
    { key: 'entityType', header: 'Entidad', width: '140px' },
    { key: 'actorRole', header: 'Actor', width: '160px' },
    { key: 'details', header: 'Detalle saneado', minWidth: '240px' },
  ];
  readonly auditLog = computed<AuditLogEntry[]>(() => {
    const list = [...(this.data()?.auditLog ?? [])];
    return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  });
  readonly events = computed<AuditEvent[]>(() => {
    const list = [...(this.data()?.events ?? [])];
    return list.sort((a, b) => {
      const byBlock = (b.blockNumber ?? -1) - (a.blockNumber ?? -1);
      if (byBlock !== 0) return byBlock;
      return Date.parse(b.timestamp ?? '') - Date.parse(a.timestamp ?? '');
    });
  });

  ngOnInit(): void {
    void this.load(null);
  }

  reload(): void {
    void this.load(this.data()?.election.id ?? this.selectedElectionId(), this.data() !== null);
  }

  onElectionSelected(value: unknown): void {
    if (typeof value !== 'string' || !value || value === this.data()?.election.id) return;
    this.selectedElectionId.set(value);
    void this.load(value);
  }

  onTabChange(id: string): void {
    this.activeBallotId.set(id);
  }

  eventMeta(type: AuditEventType | string): EventPresentation {
    switch (type) {
      case 'VOTE_CAST':
        return { label: 'Voto emitido', variant: 'success', icon: 'check-square' };
      case 'CREDENTIAL_ISSUED':
        return { label: 'Credencial emitida', variant: 'success', icon: 'shield-check' };
      case 'CREDENTIAL_REVOKED':
        return { label: 'Credencial revocada', variant: 'danger', icon: 'shield-alert' };
      case 'ELIGIBILITY_CHANGED':
        return { label: 'Padrón actualizado', variant: 'info', icon: 'user-check' };
      case 'ELECTION_STATE_CHANGED':
        return { label: 'Estado de elección', variant: 'info', icon: 'refresh-cw' };
      case 'ELECTION_REGISTERED':
        return { label: 'Elección registrada', variant: 'neutral', icon: 'building-2' };
      case 'BALLOT_REGISTERED':
        return { label: 'Cédula registrada', variant: 'neutral', icon: 'list' };
      case 'OPTION_REGISTERED':
        return { label: 'Lista registrada', variant: 'neutral', icon: 'list-ordered' };
      default:
        return { label: 'Evento electoral', variant: 'neutral', icon: 'info' };
    }
  }

  syncStatusLabel(status: SyncTransaction['status']): string {
    return status === 'confirmed' ? 'Confirmada' : status === 'failed' ? 'Fallida' : 'Pendiente';
  }

  syncStatusVariant(status: SyncTransaction['status']): string {
    return status === 'confirmed' ? 'success' : status === 'failed' ? 'danger' : 'warning';
  }

  explorerTxUrl(hash: string | null): string | null {
    return this.runtime.explorerTxUrl(hash);
  }

  short(value: string | null, start = 12, end = 8): string {
    return shortenHex(value, start, end);
  }

  date(value: string | null): string {
    return formatDateTime(value);
  }

  numberLabel(value: number): string {
    return formatNumber(value);
  }

  detailsLabel(details: Record<string, unknown>): string {
    const keys = Object.keys(details ?? {});
    if (keys.length === 0) return '—';
    try {
      const raw = JSON.stringify(details);
      return raw.length > 180 ? `${raw.slice(0, 177)}…` : raw;
    } catch {
      return '—';
    }
  }

  async load(electionId: string | null, preserve = false): Promise<void> {
    if (preserve) this.refreshing.set(true);
    else this.loading.set(true);
    this.error.set(null);
    try {
      const result = await this.view.loadAuditView(electionId);
      this.data.set(result);
      this.selectedElectionId.set(result.election.id);
      const stillThere = result.election.ballots.some((ballot) => ballot.id === this.activeBallotId());
      if (!stillThere) {
        this.activeBallotId.set(result.election.ballots[0]?.id ?? '');
      }
    } catch (cause) {
      const appError = toAppError(cause, 'AUDIT_LOAD_FAILED', 'No se pudieron cargar los resultados y la auditoría.');
      this.error.set(appError.message);
      if (!preserve) this.data.set(null);
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }
}
