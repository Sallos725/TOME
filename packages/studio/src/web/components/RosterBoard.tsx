import { useMemo, useRef, useState } from 'react';
import type { BotIR } from '@tome/core';
import { useI18n } from '../i18n.js';
import { IconNetwork } from './Icons.js';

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
  const [zoom, setZoom] = useState(1);
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>({});
  const dragRef = useRef<{ uid: string; startX: number; startY: number; origDx: number; origDy: number; moved: boolean } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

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

    const getPos = (uid: string, baseX: number, baseY: number) => {
      const off = nodeOffsets[uid];
      return { x: baseX + (off?.dx ?? 0), y: baseY + (off?.dy ?? 0) };
    };

    activeFolders.forEach((f, fIdx) => {
      const angle = (2 * Math.PI * fIdx) / fCount - Math.PI / 2;
      const hubUid = `hub:${f.id}`;
      const hubPos = getPos(hubUid, cx + Math.cos(angle) * 145, cy + Math.sin(angle) * 110);
      const hubX = hubPos.x;
      const hubY = hubPos.y;
      const color = folderMeta.get(f.id)?.color ?? '#638cff';

      nodes.push({
        uid: hubUid,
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
        const baseX = Math.max(40, Math.min(width - 40, hubX + Math.cos(spread) * radius));
        const baseY = Math.max(24, Math.min(height - 24, hubY + Math.sin(spread) * radius));
        const pos = getPos(entry.uid, baseX, baseY);
        nodes.push({
          uid: entry.uid,
          id: entry.id,
          title: entry.title,
          x: pos.x,
          y: pos.y,
          color,
        });
        nodeById.set(entry.id, pos);
        edges.push({ x1: hubX, y1: hubY, x2: pos.x, y2: pos.y, kind: 'folder' });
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
  }, [folders, hiddenFolders, filtered, folderMeta, nodeOffsets]);

  const toSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const vbW = graphData.width / zoom;
    const vbH = graphData.height / zoom;
    return {
      x: ((clientX - rect.left) / rect.width) * vbW,
      y: ((clientY - rect.top) / rect.height) * vbH,
    };
  };

  return (
    <div>
      <div className="card-header">
        <h2 className="card-title">
          <IconNetwork size={16} style={{ color: 'var(--accent)' }} />
          <span>{t('rosterTitle')}</span>
        </h2>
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
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 8,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <span className="field-label">
            {t('rosterGraphTitle')} — {t('dragHint')}
          </span>
          <div style={{ display: 'flex', gap: 5 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.2).toFixed(1)))}
            >
              {t('zoomIn')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}
            >
              {t('zoomOut')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setZoom(1);
                setNodeOffsets({});
              }}
            >
              {t('resetLayout')}
            </button>
          </div>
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
            ref={svgRef}
            viewBox={`${(graphData.width - graphData.width / zoom) / 2} ${(graphData.height - graphData.height / zoom) / 2} ${graphData.width / zoom} ${graphData.height / zoom}`}
            style={{ width: '100%', minHeight: 360, display: 'block', userSelect: 'none' }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              if (!d) return;
              const cur = toSvgCoords(e.clientX, e.clientY);
              const dx = d.origDx + (cur.x - d.startX);
              const dy = d.origDy + (cur.y - d.startY);
              if (Math.abs(cur.x - d.startX) > 3 || Math.abs(cur.y - d.startY) > 3) {
                d.moved = true;
              }
              setNodeOffsets((prev) => ({ ...prev, [d.uid]: { dx, dy } }));
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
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
                style={{ cursor: node.isHub ? 'grab' : 'pointer' }}
                onPointerDown={(e) => {
                  const pt = toSvgCoords(e.clientX, e.clientY);
                  const curOff = nodeOffsets[node.uid] ?? { dx: 0, dy: 0 };
                  dragRef.current = {
                    uid: node.uid,
                    startX: pt.x,
                    startY: pt.y,
                    origDx: curOff.dx,
                    origDy: curOff.dy,
                    moved: false,
                  };
                }}
                onClick={() => {
                  if (!node.isHub && !dragRef.current?.moved) onSelectEntry(node.uid);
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
