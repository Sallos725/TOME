import { useMemo, useRef, useState } from 'react';
import type { StudioWorkspaceState } from '../../server/types.js';
import { useScrollPreservation } from '../hooks/useScrollPreservation.js';
import { useI18n } from '../i18n.js';
import {
  IconBot,
  IconChevronDown,
  IconChevronRight,
  IconCompass,
  IconFileText,
  IconFolder,
  IconFolderOpen,
  IconGitBranch,
  IconGlobe,
  IconImage,
  IconMail,
  IconMessage,
  IconNetwork,
  IconOverview,
  IconPalette,
  IconPlus,
  IconPuzzle,
  IconScale,
  IconSearch,
  IconSettings,
  IconSliders,
  IconTable,
  IconWand,
  IconZap,
} from './Icons.js';

export type ActiveSelection =
  | { kind: 'overview' }
  | { kind: 'assets' }
  | { kind: 'forge' }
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
  const { t, locale } = useI18n();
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
        <div className="explorer-search-wrap">
          <IconSearch size={13} className="explorer-search-icon" />
          <input
            type="text"
            className="input explorer-search-input"
            placeholder={t('searchLorePlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={t('searchLorePlaceholder')}
          />
        </div>
        <button
          type="button"
          className="btn btn-sm"
          style={{ width: '100%' }}
          disabled={!ir || wf.sources.length === 0}
          onClick={onOpenNewEntry}
        >
          <IconPlus size={14} style={{ color: 'var(--accent)' }} />
          <span>{locale === 'ko' ? '새 로어북 항목' : 'New Lorebook Entry'}</span>
        </button>
      </div>

      <div ref={scrollRef} className="explorer-scroll">
        {/* Bot Basics */}
        <div className="nav-section-header">{t('secBotBasics')}</div>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'overview' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'overview' })}
        >
          <span className="nav-item-label">
            <IconOverview size={14} />
            <span className="nav-entry-title">{t('itemOverview')}</span>
          </span>
        </button>
        {wf.descriptionFile && (
          <button
            type="button"
            className={`nav-item ${isFileSelected(wf.descriptionFile) ? 'active' : ''}`}
            onClick={() =>
              onSelect({ kind: 'file', path: wf.descriptionFile!, labelKey: 'itemDescription' })
            }
          >
            <span className="nav-item-label">
              <IconFileText size={14} />
              <span className="nav-entry-title">{t('itemDescription')}</span>
            </span>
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
            <span className="nav-item-label">
              <IconMessage size={14} />
              <span className="nav-entry-title">{t('itemCreatorNotes')}</span>
            </span>
          </button>
        )}
        <button
          type="button"
          className={`nav-item ${selection.kind === 'assets' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'assets' })}
        >
          <span className="nav-item-label">
            <IconImage size={14} />
            <span className="nav-entry-title">{t('itemAssets')}</span>
          </span>
          <span className="badge">{ir?.assets.length ?? 0}</span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'forge' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'forge' })}
        >
          <span className="nav-item-label">
            <IconWand size={14} />
            <span className="nav-entry-title">{t('itemAssetForge')}</span>
          </span>
          <span className="badge badge-info">NAI</span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'settings' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'settings', tab: 'appearance' })}
        >
          <span className="nav-item-label">
            <IconSettings size={14} />
            <span className="nav-entry-title">{locale === 'ko' ? '설정' : 'Settings'}</span>
          </span>
        </button>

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
                className="btn btn-ghost btn-sm"
                style={{ padding: '1px 6px', fontSize: 11 }}
                onClick={onCreateGreeting}
              >
                <IconPlus size={11} />
                <span>{locale === 'ko' ? '추가' : 'Add'}</span>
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
                  <span className="nav-item-label">
                    <IconMail size={14} />
                    <span className="nav-entry-title">{name}</span>
                  </span>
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
                  {isCollapsed ? (
                    <IconChevronRight size={13} />
                  ) : (
                    <IconChevronDown size={13} />
                  )}
                  {isCollapsed ? <IconFolder size={13} /> : <IconFolderOpen size={13} />}
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {folder.name}
                  </span>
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
              <span className="nav-entry-title">
                <IconFileText size={13} />
                <span>{t('ungrouped')}</span>
              </span>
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
            <span className="nav-item-label">
              <IconSliders size={14} />
              <span className="nav-entry-title">{t('itemToggles')}</span>
            </span>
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
            <span className="nav-item-label">
              <IconZap size={14} />
              <span className="nav-entry-title">
                {t('itemRegex')} ({sf.split('/').pop()})
              </span>
            </span>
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
            <span className="nav-item-label">
              <IconPalette size={14} />
              <span className="nav-entry-title">
                {t('itemStyle')} ({stf.split('/').pop()})
              </span>
            </span>
          </button>
        ))}

        {/* Visual Board */}
        <div className="nav-section-header">{t('secVisual')}</div>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'roster' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'roster' })}
        >
          <span className="nav-item-label">
            <IconNetwork size={14} />
            <span className="nav-entry-title">{t('itemRoster')}</span>
          </span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'docs-sync' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'docs-sync' })}
        >
          <span className="nav-item-label">
            <IconTable size={14} />
            <span className="nav-entry-title">{t('itemDocsSync')}</span>
          </span>
        </button>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'git' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'git' })}
        >
          <span className="nav-item-label">
            <IconGitBranch size={14} />
            <span className="nav-entry-title">{t('itemGitPanel')}</span>
          </span>
        </button>

        {/* SSOT · ADR · AI Guides */}
        <div className="nav-section-header">{t('secGovernance')}</div>
        <button
          type="button"
          className={`nav-item ${selection.kind === 'governance' ? 'active' : ''}`}
          onClick={() => onSelect({ kind: 'governance' })}
        >
          <span className="nav-item-label">
            <IconCompass size={14} />
            <span className="nav-entry-title">{t('itemGovernanceHub')}</span>
          </span>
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
            <span className="nav-entry-title">
              <IconBot size={13} />
              <span>{g}</span>
            </span>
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
              <span className="nav-entry-title">
                <IconPuzzle size={13} />
                <span>{name}</span>
              </span>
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
              <span className="nav-entry-title">
                <IconGlobe size={13} />
                <span>{name}</span>
              </span>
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
              <span className="nav-entry-title">
                <IconScale size={13} />
                <span>{name}</span>
              </span>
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
            <span className="nav-entry-title">
              <IconFileText size={13} />
              <span>{od}</span>
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
