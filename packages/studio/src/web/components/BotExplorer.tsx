import { useMemo, useRef, useState } from 'react';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';
import { useI18n } from '../i18n.js';

export type ActiveSelection =
  | { kind: 'overview' }
  | { kind: 'governance' }
  | { kind: 'git' }
  | {
      kind: 'file';
      path: string;
      labelKey:
        | 'itemDescription'
        | 'itemCreatorNotes'
        | 'itemToggles'
        | 'itemRegex'
        | 'itemStyle'
        | 'secGreetings'
        | 'itemAgentsGuide'
        | 'itemSkillDoc'
        | 'itemAdr'
        | 'itemWorldDoc'
        | 'itemOtherDoc';
      title?: string;
    }
  | { kind: 'entry'; uid: string }
  | { kind: 'roster' }
  | { kind: 'docs-sync' }
  | { kind: 'settings'; tab?: 'appearance' | 'tokenizer' | 'ai' | 'mcp' };

interface BotExplorerProps {
  state: StudioWorkspaceState;
  selection: ActiveSelection;
  onSelect: (sel: ActiveSelection) => void;
  onOpenNewEntry: () => void;
  onCreateGreeting: () => void;
}

export function BotExplorer({
  state,
  selection,
  onSelect,
  onOpenNewEntry,
  onCreateGreeting,
}: BotExplorerProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const scrollRef = useRef<HTMLDivElement>(null);

  const ir = state.ir;
  const wf = state.workspaceFiles;
  const folders = ir?.lorebook.folders ?? [];
  const entries = ir?.lorebook.entries ?? [];

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q) ||
        e.origin.file.toLowerCase().includes(q) ||
        e.keys.some((k) => k.toLowerCase().includes(q)),
    );
  }, [entries, search]);

  const entriesByFolder = useMemo(() => {
    const map = new Map<string | null, typeof filteredEntries>();
    for (const f of folders) map.set(f.id, []);
    map.set(null, []);
    for (const e of filteredEntries) {
      const key = e.folderId && map.has(e.folderId) ? e.folderId : null;
      map.get(key)!.push(e);
    }
    return map;
  }, [folders, filteredEntries]);

  useScrollPreservation(
    [scrollRef],
    [state.revision, filteredEntries.length, collapsedFolders],
    'explorer',
  );

  const toggleFolder = (id: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const isFileSelected = (p: string | undefined) =>
    Boolean(p && selection.kind === 'file' && selection.path === p);

  return (
    <aside className="explorer-pane" aria-label="Bot Explorer">
      <div className="explorer-top">
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%' }}
          disabled={!ir || wf.sources.length === 0}
          onClick={onOpenNewEntry}
        >
          {t('newEntryBtn')}
        </button>
        <input
          type="text"
          className="input"
          placeholder={t('searchLorePlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('searchLorePlaceholder')}
        />
      </div>

      <div ref={scrollRef} className="explorer-scroll">
        {/* Bot Basics */}
        <div className="nav-section-header">{t('secBotBasics')}</div>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'overview' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'overview' })}
        >
          <span>📋 {t('itemOverview')}</span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'settings' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'settings', tab: 'appearance' })}
        >
          <span>{t('settingsBtn')}</span>
        </button>
        {wf.descriptionFile && (
          <button
            type="button"
            className={`nav-item ${isFileSelected(wf.descriptionFile) ? 'active' : ''}`}
            onClick={() =>
              onSelect({ kind: 'file', path: wf.descriptionFile!, labelKey: 'itemDescription' })
            }
          >
            <span>📝 {t('itemDescription')}</span>
          </button>
        )}
        {wf.creatorNotesFile && (
          <button
            type="button"
            className={`nav-item ${isFileSelected(wf.creatorNotesFile) ? 'active' : ''}`}
            onClick={() =>
              onSelect({ kind: 'file', path: wf.creatorNotesFile!, labelKey: 'itemCreatorNotes' })
            }
          >
            <span>💬 {t('itemCreatorNotes')}</span>
          </button>
        )}

        {/* First Messages */}
        {wf.greetingFiles.length > 0 && (
          <>
            <div
              className="nav-section-header"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <span>
                {t('secGreetings')} ({wf.greetingFiles.length})
              </span>
              <button
                type="button"
                className="btn btn-sm"
                style={{ padding: '1px 6px', fontSize: 11 }}
                onClick={onCreateGreeting}
              >
                {t('addGreetingBtn')}
              </button>
            </div>
            {wf.greetingFiles.map((gf, idx) => {
              const name = gf.split('/').pop() ?? gf;
              return (
                <button
                  key={gf}
                  type="button"
                  className={`nav-item ${isFileSelected(gf) ? 'active' : ''}`}
                  onClick={() =>
                    onSelect({
                      kind: 'file',
                      path: gf,
                      labelKey: 'secGreetings',
                      title: `${idx === 0 ? '#1 (기본)' : `#${idx + 1}`} ${name}`,
                    })
                  }
                >
                  <span className="nav-entry-title">✉️ {name}</span>
                  {idx === 0 && <span className="badge badge-info">1st</span>}
                </button>
              );
            })}
          </>
        )}

        {/* Lorebook Folder Tree */}
        <div className="nav-section-header">
          {t('secLorebook')} ({filteredEntries.length})
        </div>
        {folders.map((folder) => {
          const items = entriesByFolder.get(folder.id) ?? [];
          if (search.trim().length > 0 && items.length === 0) return null;
          const isCollapsed = collapsedFolders.has(folder.id) && search.trim().length === 0;
          return (
            <div key={folder.id}>
              <button
                type="button"
                className="folder-toggle"
                onClick={() => toggleFolder(folder.id)}
              >
                <span className="nav-entry-title">
                  {isCollapsed ? '▸' : '▾'} 📁 {folder.name}
                </span>
                <span className="badge">{items.length}</span>
              </button>
              {!isCollapsed &&
                items.map((entry) => (
                  <button
                    key={entry.uid}
                    type="button"
                    className={`nav-entry ${
                      selection.kind === 'entry' && selection.uid === entry.uid ? 'active' : ''
                    }`}
                    onClick={() => onSelect({ kind: 'entry', uid: entry.uid })}
                  >
                    <span className="nav-entry-title">{entry.title}</span>
                    {entry.isSlot ? (
                      <span className="badge">{t('slotChip')}</span>
                    ) : entry.alwaysActive ? (
                      <span className="badge badge-info">{t('alwaysChip')}</span>
                    ) : null}
                  </button>
                ))}
            </div>
          );
        })}

        {(entriesByFolder.get(null)?.length ?? 0) > 0 && (
          <div>
            <div className="folder-toggle" style={{ cursor: 'default' }}>
              <span>📄 {t('ungrouped')}</span>
              <span className="badge">{entriesByFolder.get(null)!.length}</span>
            </div>
            {entriesByFolder.get(null)!.map((entry) => (
              <button
                key={entry.uid}
                type="button"
                className={`nav-entry ${
                  selection.kind === 'entry' && selection.uid === entry.uid ? 'active' : ''
                }`}
                onClick={() => onSelect({ kind: 'entry', uid: entry.uid })}
              >
                <span className="nav-entry-title">{entry.title}</span>
              </button>
            ))}
          </div>
        )}

        {/* Presentation & Scripts */}
        <div className="nav-section-header">{t('secPresentation')}</div>
        {wf.togglesFile && (
          <button
            type="button"
            className={`nav-item ${isFileSelected(wf.togglesFile) ? 'active' : ''}`}
            onClick={() =>
              onSelect({ kind: 'file', path: wf.togglesFile!, labelKey: 'itemToggles' })
            }
          >
            <span>🎛️ {t('itemToggles')}</span>
            <span className="badge">{ir?.toggles.filter((x) => x.key).length ?? 0}</span>
          </button>
        )}
        {wf.scriptFiles.map((sf) => (
          <button
            key={sf}
            type="button"
            className={`nav-item ${isFileSelected(sf) ? 'active' : ''}`}
            onClick={() =>
              onSelect({
                kind: 'file',
                path: sf,
                labelKey: 'itemRegex',
                title: sf.split('/').pop(),
              })
            }
          >
            <span className="nav-entry-title">⚡ {t('itemRegex')} ({sf.split('/').pop()})</span>
            <span className="badge">{ir?.regex.length ?? 0}</span>
          </button>
        ))}
        {wf.styleFiles.map((stf) => (
          <button
            key={stf}
            type="button"
            className={`nav-item ${isFileSelected(stf) ? 'active' : ''}`}
            onClick={() =>
              onSelect({
                kind: 'file',
                path: stf,
                labelKey: 'itemStyle',
                title: stf.split('/').pop(),
              })
            }
          >
            <span className="nav-entry-title">🎨 {t('itemStyle')} ({stf.split('/').pop()})</span>
          </button>
        ))}

        {/* Visual Board */}
        <div className="nav-section-header">{t('secVisual')}</div>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'roster' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'roster' })}
        >
          <span>🕸️ {t('itemRoster')}</span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'docs-sync' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'docs-sync' })}
        >
          <span>📊 {t('itemDocsSync')}</span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'git' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'git' })}
        >
          <span>🌿 {t('itemGitPanel')}</span>
        </button>

        {/* SSOT · ADR · AI Guides */}
        <div className="nav-section-header">{t('secGovernance')}</div>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'governance' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'governance' })}
        >
          <span>🧭 {t('itemGovernanceHub')}</span>
          <span className="badge">
            {wf.docs.agentGuides.length +
              wf.docs.skillDocs.length +
              wf.docs.adrs.length +
              wf.docs.worldDocs.length}
          </span>
        </button>

        {wf.docs.agentGuides.map((g) => (
          <button
            key={g}
            type="button"
            className={`nav-entry ${isFileSelected(g) ? 'active' : ''}`}
            onClick={() =>
              onSelect({ kind: 'file', path: g, labelKey: 'itemAgentsGuide', title: g })
            }
          >
            <span className="nav-entry-title">🤖 {g}</span>
          </button>
        ))}

        {wf.docs.skillDocs.map((sk) => {
          const name = sk.split('/').pop() ?? sk;
          return (
            <button
              key={sk}
              type="button"
              className={`nav-entry ${isFileSelected(sk) ? 'active' : ''}`}
              onClick={() =>
                onSelect({ kind: 'file', path: sk, labelKey: 'itemSkillDoc', title: name })
              }
            >
              <span className="nav-entry-title">🧩 {name}</span>
            </button>
          );
        })}

        {wf.docs.worldDocs.map((w) => {
          const name = w.split('/').pop() ?? w;
          return (
            <button
              key={w}
              type="button"
              className={`nav-entry ${isFileSelected(w) ? 'active' : ''}`}
              onClick={() =>
                onSelect({ kind: 'file', path: w, labelKey: 'itemWorldDoc', title: name })
              }
            >
              <span className="nav-entry-title">🌍 {name}</span>
            </button>
          );
        })}

        {wf.docs.adrs.map((adr) => {
          const name = adr.split('/').pop() ?? adr;
          return (
            <button
              key={adr}
              type="button"
              className={`nav-entry ${isFileSelected(adr) ? 'active' : ''}`}
              onClick={() =>
                onSelect({ kind: 'file', path: adr, labelKey: 'itemAdr', title: name })
              }
            >
              <span className="nav-entry-title">📐 {name}</span>
            </button>
          );
        })}

        {wf.docs.otherDocs.map((od) => (
          <button
            key={od}
            type="button"
            className={`nav-entry ${isFileSelected(od) ? 'active' : ''}`}
            onClick={() =>
              onSelect({ kind: 'file', path: od, labelKey: 'itemOtherDoc', title: od })
            }
          >
            <span className="nav-entry-title">📄 {od}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
