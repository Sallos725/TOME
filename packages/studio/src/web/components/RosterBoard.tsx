import { useMemo, useState } from 'react';
import type { BotIR } from '@tome/core';
import { useI18n } from '../i18n.js';

interface RosterBoardProps {
  ir: BotIR;
  onSelectEntry: (uid: string) => void;
}

const FOLDER_COLORS = [
  '#638cff',
  '#34d399',
  '#f59e0b',
  '#a78bfa',
  '#fb7185',
  '#38bdf8',
  '#fbbf24',
];

export function RosterBoard({ ir, onSelectEntry }: RosterBoardProps) {
  const { t } = useI18n();
  const folders = ir.lorebook.folders;
  const entries = ir.lorebook.entries;

  const allFolderIds = useMemo(
    () => [...folders.map((f) => f.id), '__ungrouped__'],
    [folders],
  );
  const [hiddenFolders, setHiddenFolders] = useState<Set<string>>(() => new Set());
  const [search, setSearch] = useState('');

  const allChecked = hiddenFolders.size === 0;
  const toggleAll = () =>
    setHiddenFolders(allChecked ? new Set(allFolderIds) : new Set());
  const toggleFolder = (id: string) => {
    setHiddenFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const folderMeta = useMemo(() => {
    const map = new Map<string, { name: string; color: string; index: number }>();
    folders.forEach((f, idx) => {
      map.set(f.id, {
        name: f.name,
        color: FOLDER_COLORS[idx % FOLDER_COLORS.length]!,
        index: idx,
      });
    });
    return map;
  }, [folders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      const fKey = e.folderId ?? '__ungrouped__';
      if (hiddenFolders.has(fKey)) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q) ||
        e.keys.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [entries, hiddenFolders, search]);

  // Build radial cluster layout for SVG graph
  const graphData = useMemo(() => {
    const width = 820;
    const height = 420;
    const cx = width / 2;
    const cy = height / 2;

    const activeFolders = folders.filter((f) => !hiddenFolders.has(f.id));
    const fCount = Math.max(1, activeFolders.length);

    const nodes: Array<{
      uid: string;
      id: string;
      title: string;
      x: number;
      y: number;
      color: string;
      isHub?: boolean;
    }> = [];
    const nodeById = new Map<string, { x: number; y: number }>();
    const edges: Array<{ x1: number; y1: number; x2: number; y2: number; kind: 'folder' | 'link' }> = [];

    activeFolders.forEach((f, fIdx) => {
      const angle = (2 * Math.PI * fIdx) / fCount - Math.PI / 2;
      const hubX = cx + Math.cos(angle) * 145;
      const hubY = cy + Math.sin(angle) * 110;
      const color = folderMeta.get(f.id)?.color ?? '#638cff';

      nodes.push({
        uid: `hub:${f.id}`,
        id: f.id,
        title: f.name,
        x: hubX,
        y: hubY,
        color,
        isHub: true,
      });

      const children = filtered.filter((e) => e.folderId === f.id);
      children.forEach((entry, cIdx) => {
        const spread = (2 * Math.PI * cIdx) / Math.max(1, children.length);
        const radius = 58 + (cIdx % 2) * 20;
        const nx = Math.max(40, Math.min(width - 40, hubX + Math.cos(spread) * radius));
        const ny = Math.max(24, Math.min(height - 24, hubY + Math.sin(spread) * radius));
        nodes.push({
          uid: entry.uid,
          id: entry.id,
          title: entry.title,
          x: nx,
          y: ny,
          color,
        });
        nodeById.set(entry.id, { x: nx, y: ny });
        edges.push({ x1: hubX, y1: hubY, x2: nx, y2: ny, kind: 'folder' });
      });
    });

    // Cross-links between entries (`links: [...]`)
    for (const entry of filtered) {
      const src = nodeById.get(entry.id);
      if (!src) continue;
      for (const targetId of entry.links) {
        const dst = nodeById.get(targetId);
        if (dst) {
          edges.push({ x1: src.x, y1: src.y, x2: dst.x, y2: dst.y, kind: 'link' });
        }
      }
    }

    return { width, height, nodes, edges };
  }, [folders, hiddenFolders, filtered, folderMeta]);

  return (
    <div>
      <div className="card-header">
        <h2 className="card-title">🕸️ {t('rosterTitle')}</h2>
        <input
          type="text"
          className="input"
          placeholder={t('searchLorePlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: 240 }}
        />
      </div>

      {/* Folder multi-select filter with Select All */}
      <div className="card-box" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <label className="checkbox-label" style={{ fontWeight: 700 }}>
          <input type="checkbox" checked={allChecked} onChange={toggleAll} />
          {t('selectAll')}
        </label>
        {folders.map((f) => (
          <label key={f.id} className="checkbox-label">
            <input
              type="checkbox"
              checked={!hiddenFolders.has(f.id)}
              onChange={() => toggleFolder(f.id)}
            />
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: folderMeta.get(f.id)?.color,
                display: 'inline-block',
              }}
            />
            {f.name}
          </label>
        ))}
      </div>

      {/* Interactive SVG Cluster / Link Map */}
      <div className="card-box">
        <div className="field-label" style={{ marginBottom: 8 }}>
          {t('rosterGraphTitle')}
        </div>
        <div
          style={{
            background: 'var(--bg)',
            border: '1px solid var(--border)',
            borderRadius: 6,
            overflow: 'auto',
          }}
        >
          <svg
            viewBox={`0 0 ${graphData.width} ${graphData.height}`}
            style={{ width: '100%', minHeight: 340, display: 'block' }}
          >
            {graphData.edges.map((ed, idx) => (
              <line
                key={idx}
                x1={ed.x1}
                y1={ed.y1}
                x2={ed.x2}
                y2={ed.y2}
                stroke={ed.kind === 'link' ? '#f59e0b' : '#2a3347'}
                strokeWidth={ed.kind === 'link' ? 1.8 : 1}
                strokeDasharray={ed.kind === 'link' ? '4 2' : undefined}
              />
            ))}
            {graphData.nodes.map((node) => (
              <g
                key={node.uid}
                style={{ cursor: node.isHub ? 'default' : 'pointer' }}
                onClick={() => {
                  if (!node.isHub) onSelectEntry(node.uid);
                }}
              >
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={node.isHub ? 12 : 6.5}
                  fill={node.color}
                  fillOpacity={node.isHub ? 0.35 : 0.9}
                  stroke={node.color}
                  strokeWidth={node.isHub ? 2 : 1.2}
                />
                <title>{node.title}</title>
                <text
                  x={node.x + (node.isHub ? 15 : 9)}
                  y={node.y + 4}
                  fill={node.isHub ? '#e8eef9' : '#94a3be'}
                  fontSize={node.isHub ? 11.5 : 10}
                  fontWeight={node.isHub ? 700 : 400}
                >
                  {node.title.length > 16 ? `${node.title.slice(0, 15)}…` : node.title}
                </text>
              </g>
            ))}
          </svg>
        </div>
      </div>

      {/* Matrix table */}
      <div className="card-box">
        <div className="field-label" style={{ marginBottom: 8 }}>
          {t('rosterTableTitle')} ({filtered.length})
        </div>
        <div className="inner-scroll" style={{ maxHeight: 380 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('colFolder')}</th>
                <th>{t('colTitle')}</th>
                <th>{t('colKeys')}</th>
                <th>{t('colOrder')}</th>
                <th>{t('colToggle')}</th>
                <th>{t('colOrigin')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry) => (
                <tr
                  key={entry.uid}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectEntry(entry.uid)}
                >
                  <td>
                    <span className="badge">
                      {entry.folderId ? folderMeta.get(entry.folderId)?.name ?? entry.folderId : t('ungrouped')}
                    </span>
                  </td>
                  <td style={{ fontWeight: 600 }}>{entry.title}</td>
                  <td className="mono" style={{ color: 'var(--text-muted)' }}>
                    {entry.alwaysActive ? t('alwaysChip') : entry.keys.join(', ') || '—'}
                  </td>
                  <td className="mono">{entry.order}</td>
                  <td className="mono">{entry.toggle ?? '—'}</td>
                  <td className="mono" style={{ color: 'var(--text-muted)' }}>
                    {entry.origin.file}:{entry.origin.startLine}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
