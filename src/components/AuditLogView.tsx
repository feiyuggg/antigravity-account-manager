import { Terminal, Trash2 } from 'lucide-react';
import { type AppMessages, getMessages } from '../../shared/i18n';
import type { AuditEntry, ResolvedLanguage } from '../../shared/types';

function getSourceBadge(
  source: AuditEntry['source'],
  a: AppMessages['audit'],
): { label: string; className: string; isCli?: boolean } {
  switch (source) {
    case 'AGY_CLI':
      return { label: a.sourceAgyCli, className: 'chip cli', isCli: true };
    case 'GFLOW_CLI':
      return { label: a.sourceGflowCli, className: 'chip accent' };
    case 'COLAB_CLI':
      return { label: a.sourceColabCli, className: 'chip credits' };
    case 'ACP_RPC':
      return { label: a.sourceAcpRpc, className: 'chip' };
    case 'ACP_TERMINAL':
      return { label: a.sourceAcpTerminal, className: 'chip' };
    case 'ENV_ISOLATION':
      return { label: a.sourceEnvIsolation, className: 'chip' };
    case 'APP_LIFECYCLE':
      return { label: a.sourceAppLifecycle, className: 'chip' };
    default:
      return { label: source, className: 'chip' };
  }
}

interface AuditLogViewProps {
  lang: ResolvedLanguage;
  entries: AuditEntry[];
  onClear: () => void;
}

export function AuditLogView({ lang, entries, onClear }: AuditLogViewProps) {
  const a = getMessages(lang).audit;
  return (
    <div className="container">
      <div className="section-header">
        <div>
          <h2 className="section-title">{a.title}</h2>
          <div className="section-subtitle">{a.subtitle}</div>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={entries.length === 0}
          onClick={onClear}
        >
          <Trash2 size={13} />
          {a.clearBtn}
        </button>
      </div>

      <section className="card audit-table-wrap">
        {entries.length === 0 ? (
          <div
            style={{
              padding: '32px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '13px',
            }}
          >
            {a.empty}
          </div>
        ) : (
          <table className="audit-table">
            <thead>
              <tr>
                <th>{a.colTime}</th>
                <th>{a.colSource}</th>
                <th>{a.colOp}</th>
                <th>{a.colStatus}</th>
                <th>{a.colDuration}</th>
                <th>{a.colDetail}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((item) => (
                <tr key={item.id}>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                    {new Date(item.timestamp).toLocaleTimeString(lang === 'zh-CN' ? 'zh-CN' : 'en-US')}
                  </td>
                  <td>
                    {(() => {
                      const badge = getSourceBadge(item.source, a);
                      return (
                        <span className={badge.className} title={item.source}>
                          {badge.isCli && <Terminal size={11} />}
                          {badge.label}
                        </span>
                      );
                    })()}
                  </td>
                  <td className="mono">{item.operation}</td>
                  <td>
                    <span
                      className={`chip ${
                        item.status === 'ok'
                          ? 'good'
                          : item.status === 'error'
                            ? 'warn'
                            : 'accent'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                    {typeof item.durationMs === 'number' ? `${item.durationMs}ms` : '—'}
                  </td>
                  <td style={{ color: 'var(--text-secondary)', wordBreak: 'break-all' }}>
                    {item.detail || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
