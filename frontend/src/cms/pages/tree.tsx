import {
  Crosshair,
  GitBranch,
  List,
  Network,
  Pencil,
  Unlink,
  UserPlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  api,
  infoOf,
  type Entity,
  type ErrorInfo,
  type Item,
  type Schemas,
  type Tree,
  type TreeLink,
  type TreePerson,
} from '../api';
import { errorText, useI18n, type I18n } from '../i18n';
import { emptyWork, settleFact, toData, type Work } from '../lib/form';
import { CARD, layoutTree, type Layout } from '../lib/treeLayout';
import { useSession } from '../session';
import { Async, Btn, Confirm, Dialog, Note, Page, StatusTag, useLoad } from '../ui/base';
import { EntityFields } from '../ui/EntityFields';
import { Field, Radios } from '../ui/Field';
import { RefPicker } from '../ui/RefPicker';
import { Sources } from '../ui/Sources';
import { useToast } from '../ui/toast';
import { RefTitle } from '../ui/values';

type Relation = 'parent' | 'child' | 'spouse';

export function TreePage() {
  const { t } = useI18n();
  const [query] = useSearchParams();
  const person = Number(query.get('person')) || 0;
  const family = Number(query.get('family')) || 0;
  const loaded = useLoad(`${person}-${family}`, async () => {
    if (!person && !family) return null;
    try {
      return await api.get<Tree>(`/tree?person=${person}&family=${family}`);
    } catch (e) {
      // род без людей сервер отвечает «не найдено», а для редактора это просто пустое дерево
      if (infoOf(e).code === 'not_found' && family) return { persons: [], links: [], cut: false };
      throw e;
    }
  });
  return (
    <Page title={t('nav.tree')}>
      {!person && !family ? (
        <Start />
      ) : (
        <Async of={loaded}>
          {(tree) =>
            tree &&
            (tree.persons.length ? (
              <TreeView
                key={`${person}-${family}`}
                tree={tree}
                person={person}
                family={family}
                reload={loaded.reload}
              />
            ) : (
              <EmptyFamily id={family} />
            ))
          }
        </Async>
      )}
    </Page>
  );
}

function EmptyFamily({ id }: { id: number }) {
  const { t } = useI18n();
  return (
    <Note>
      <p>
        <strong>
          <RefTitle entity="family" id={id} />
        </strong>
        . {t('tree.empty')}
      </p>
      <Link className="btn main" to={`/content/person/new?family_id=${id}`}>
        <UserPlus aria-hidden />
        <span>{t('tree.firstPerson')}</span>
      </Link>
    </Note>
  );
}

function Start() {
  const { t, l } = useI18n();
  const { entity } = useSession();
  const [, setQuery] = useSearchParams();
  return (
    <div className="box narrow">
      <p>{t('tree.start')}</p>
      {(['family', 'person'] as const).map((name) => (
        <Field key={name} label={l(entity(name)!.one)}>
          {(p) => (
            <RefPicker
              control={p}
              entity={name}
              value={null}
              label=""
              onChange={(id) => id && setQuery({ [name]: String(id) })}
            />
          )}
        </Field>
      ))}
    </div>
  );
}

export const years = (p: Pick<TreePerson, 'born_year' | 'died_year'>) =>
  p.born_year || p.died_year ? `${p.born_year ?? '?'}–${p.died_year ?? ''}` : '';

/** Родня человека по связям дерева. */
function relatives(tree: Tree, id: number) {
  const byId = new Map(tree.persons.map((p) => [p.id, p]));
  const out: Record<Relation, { person: TreePerson; link: TreeLink }[]> = {
    parent: [],
    spouse: [],
    child: [],
  };
  for (const link of tree.links) {
    if (link.a !== id && link.b !== id) continue;
    const person = byId.get(link.a === id ? link.b : link.a);
    if (person)
      out[link.kind === 'spouse' ? 'spouse' : link.b === id ? 'parent' : 'child'].push({ person, link });
  }
  return out;
}

function TreeView(props: { tree: Tree; person: number; family: number; reload: () => void }) {
  const { tree, person, family, reload } = props;
  const { t } = useI18n();
  const [query, setQuery] = useSearchParams();
  const [selected, setSelected] = useState(person);
  const [adding, setAdding] = useState<Relation | null>(null);
  const asList = query.get('view') === 'list';
  const layout = useMemo(() => layoutTree(tree.persons, tree.links), [tree]);
  const who = tree.persons.find((p) => p.id === selected);
  const view = (v: string) => {
    const next = new URLSearchParams(query);
    if (v) next.set('view', v);
    else next.delete('view');
    setQuery(next, { replace: true });
  };
  return (
    <>
      <div className="row">
        <div className="switch" role="group" aria-label={t('tree.view')}>
          <Btn icon={Network} aria-pressed={!asList} onClick={() => view('')}>
            {t('tree.asTree')}
          </Btn>
          <Btn icon={List} aria-pressed={asList} onClick={() => view('list')}>
            {t('tree.asList')}
          </Btn>
        </div>
        <Link to="/tree">{t('tree.other')}</Link>
        {family > 0 && (
          <Link to={`/content/family/${family}`}>
            <RefTitle entity="family" id={family} />
          </Link>
        )}
      </div>
      <p>{t(asList ? 'tree.listHelp' : 'tree.help')}</p>
      {tree.cut && <Note kind="warn">{t('tree.cut', { n: tree.persons.length })}</Note>}
      <div className={who ? 'tree-page with-panel' : 'tree-page'}>
        {asList ? (
          <TreeList tree={tree} selected={selected} onSelect={setSelected} />
        ) : (
          <Canvas tree={tree} layout={layout} selected={selected} focus={person} onSelect={setSelected} />
        )}
        {who && (
          <Panel
            key={who.id}
            tree={tree}
            person={who}
            centred={who.id === person}
            onAdd={setAdding}
            onSelect={setSelected}
            onClose={() => setSelected(0)}
            reload={reload}
          />
        )}
      </div>
      {adding && who && (
        <AddRelative
          person={who}
          relation={adding}
          onClose={() => setAdding(null)}
          onDone={() => {
            setAdding(null);
            reload();
          }}
        />
      )}
    </>
  );
}

const ZOOMS = [0.35, 0.5, 0.65, 0.8, 1, 1.2, 1.5];
const PAD = 40;

function Canvas(props: {
  tree: Tree;
  layout: Layout;
  selected: number;
  focus: number;
  onSelect: (id: number) => void;
}) {
  const { tree, layout, selected, focus, onSelect } = props;
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const byId = new Map(tree.persons.map((p) => [p.id, p]));

  const centre = useCallback(
    (id: number, z: number) => {
      const c = layout.cards.find((x) => x.id === id) ?? layout.cards[0];
      const el = box.current;
      if (!c || !el) return;
      el.scrollLeft = (c.x + CARD.w / 2 + PAD) * z - el.clientWidth / 2;
      el.scrollTop = (c.y + CARD.h / 2 + PAD) * z - el.clientHeight / 2;
    },
    [layout],
  );
  const opened = useRef(false); // после добавления родни дерево не прыгает
  useLayoutEffect(() => {
    if (opened.current) return;
    opened.current = true;
    const el = box.current!;
    // маленькое дерево помещается целиком, большое открывается на нужном человеке
    const fit = Math.min(
      el.clientWidth / (layout.width + PAD * 2),
      el.clientHeight / (layout.height + PAD * 2),
    );
    const z = fit >= 1 ? 1 : (ZOOMS.findLast((x) => x <= fit && x >= 0.8) ?? 0.8);
    setZoom(z);
    requestAnimationFrame(() => centre(focus, z));
  }, [layout, focus, centre]);
  const step = (d: 1 | -1) => {
    const z = ZOOMS[ZOOMS.indexOf(zoom) + d];
    if (!z) return;
    const el = box.current!;
    // под серединой экрана остаётся то же место дерева
    const [cx, cy] = [
      (el.scrollLeft + el.clientWidth / 2) / zoom,
      (el.scrollTop + el.clientHeight / 2) / zoom,
    ];
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = cx * z - el.clientWidth / 2;
      el.scrollTop = cy * z - el.clientHeight / 2;
    });
  };
  return (
    <div className="canvas">
      <div className="canvas-tools">
        <Btn icon={ZoomIn} disabled={zoom === ZOOMS.at(-1)} onClick={() => step(1)}>
          {t('tree.in')}
        </Btn>
        <Btn icon={ZoomOut} disabled={zoom === ZOOMS[0]} onClick={() => step(-1)}>
          {t('tree.out')}
        </Btn>
        <Btn icon={Crosshair} onClick={() => centre(selected || focus, zoom)}>
          {t('tree.centre')}
        </Btn>
      </div>
      {/* прокрутка с клавиатуры: область должна принимать фокус */}
      <div className="canvas-scroll" ref={box} role="region" aria-label={t('nav.tree')} {...FOCUSABLE}>
        <div style={{ width: (layout.width + PAD * 2) * zoom, height: (layout.height + PAD * 2) * zoom }}>
          <div className="canvas-inner" style={{ transform: `scale(${zoom}) translate(${PAD}px, ${PAD}px)` }}>
            <svg width={layout.width} height={layout.height} aria-hidden>
              {layout.lines.map((x) => (
                <path key={x.key} d={x.d} className={`${x.kind}${x.draft ? ' draft' : ''}`} />
              ))}
            </svg>
            {layout.cards.map((c) => (
              <PersonCard
                key={c.id}
                person={byId.get(c.id)!}
                pressed={c.id === selected}
                style={{ left: c.x, top: c.y, width: CARD.w, height: CARD.h }}
                onClick={() => onSelect(c.id)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
const FOCUSABLE = { tabIndex: 0 };

function PersonCard(props: {
  person: TreePerson;
  pressed: boolean;
  style?: React.CSSProperties;
  onClick: () => void;
}) {
  const { person: p } = props;
  const { t } = useI18n();
  const life = years(p);
  return (
    <button
      type="button"
      className={`pcard g-${p.gender || 'x'}`}
      aria-pressed={props.pressed}
      style={props.style}
      onClick={props.onClick}
    >
      <strong title={p.name}>{p.name}</strong>
      <span>{life || t('tree.noYears')}</span>
      {p.status === 'published' ? p.village && <small>{p.village}</small> : <StatusTag status={p.status} />}
    </button>
  );
}

/** Запасной вид: те же люди и те же действия без рисунка. Удобен скринридеру и телефону. */
function TreeList(props: { tree: Tree; selected: number; onSelect: (id: number) => void }) {
  const { tree } = props;
  const { t } = useI18n();
  return (
    <ul className="tree-list">
      {tree.persons.map((p) => {
        const kin = relatives(tree, p.id);
        return (
          <li key={p.id}>
            <PersonCard person={p} pressed={p.id === props.selected} onClick={() => props.onSelect(p.id)} />
            <p>
              {(['parent', 'spouse', 'child'] as const)
                .filter((r) => kin[r].length)
                .map((r) => `${t(`kin.${r}s`)}: ${kin[r].map((x) => x.person.name).join(', ')}`)
                .join('. ') || t('tree.alone')}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function Panel(props: {
  tree: Tree;
  person: TreePerson;
  centred: boolean;
  onAdd: (r: Relation) => void;
  onSelect: (id: number) => void;
  onClose: () => void;
  reload: () => void;
}) {
  const { person, reload } = props;
  const { t } = useI18n();
  const { can } = useSession();
  const { say, fail } = useToast();
  const kin = relatives(props.tree, person.id);
  const [cutting, setCutting] = useState<{ link: TreeLink; name: string } | null>(null);
  const h2 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // на телефоне панель под деревом: её надо показать
    if (window.innerWidth < 1100) h2.current?.scrollIntoView({ block: 'center' });
  }, []);

  const cut = async (link: TreeLink) => {
    setCutting(null);
    const url = `/content/kinship/${link.id}/status`;
    try {
      const it = await api.post<Item>(url, { version: link.version, status: 'archived' });
      reload();
      say(t('tree.cutDone'), {
        label: t('undo'),
        run: () => void api.post(url, { version: it.version, status: link.status }).then(reload, fail),
      });
    } catch (e) {
      fail(e);
      reload();
    }
  };
  return (
    <aside className="panel box" aria-label={person.name}>
      <div className="dialog-head">
        <h2 ref={h2}>{person.name}</h2>
        <Btn kind="quiet" icon={X} onClick={props.onClose}>
          {t('close')}
        </Btn>
      </div>
      <p>
        {[years(person), person.village].filter(Boolean).join(', ')} <StatusTag status={person.status} />
      </p>
      {can('content.write') && (
        <div className="stack">
          <Btn kind="main" icon={UserPlus} onClick={() => props.onAdd('child')}>
            {t('tree.add.child')}
          </Btn>
          <Btn icon={UserPlus} onClick={() => props.onAdd('parent')}>
            {t('tree.add.parent')}
          </Btn>
          <Btn icon={UserPlus} onClick={() => props.onAdd('spouse')}>
            {t('tree.add.spouse')}
          </Btn>
        </div>
      )}
      {(['parent', 'spouse', 'child'] as const).map(
        (r) =>
          kin[r].length > 0 && (
            <div key={r}>
              <h3>{t(`kin.${r}s`)}</h3>
              <ul className="kin">
                {kin[r].map(({ person: p, link }) => (
                  <li key={link.id}>
                    <button type="button" className="link" onClick={() => props.onSelect(p.id)}>
                      {p.name} {years(p)}
                    </button>
                    {link.status !== 'published' && <StatusTag status={link.status} />}
                    <Link to={`/content/kinship/${link.id}`}>
                      {link.sources ? t('col.sources', { n: link.sources }) : t('pop.addSource')}
                      <span className="hidden">: {p.name}</span>
                    </Link>
                    {can('content.write') && (
                      <Btn
                        kind="quiet"
                        icon={Unlink}
                        aria-label={`${t('tree.unlink')}: ${p.name}`}
                        onClick={() => setCutting({ link, name: p.name })}
                      >
                        {t('tree.unlink')}
                      </Btn>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
      <div className="stack">
        <Link className="btn plain" to={`/content/person/${person.id}`}>
          <Pencil aria-hidden />
          <span>{t('tree.open')}</span>
        </Link>
        {!props.centred && (
          <Link className="btn plain" to={`/tree?person=${person.id}`}>
            <GitBranch aria-hidden />
            <span>{t('tree.from')}</span>
          </Link>
        )}
      </div>
      {cutting && (
        <Confirm
          title={t('tree.unlinkTitle')}
          text={<p>{t('tree.unlinkText', { a: person.name, b: cutting.name })}</p>}
          yes={t('tree.unlink')}
          onYes={() => void cut(cutting.link)}
          onClose={() => setCutting(null)}
        />
      )}
    </aside>
  );
}

const NEW_FIELDS = ['name_az', 'gender', 'born_year', 'died_year', 'living'];

function AddRelative(props: {
  person: TreePerson;
  relation: Relation;
  onDone: () => void;
  onClose: () => void;
}) {
  const { person, relation } = props;
  const i18n = useI18n();
  const { t } = i18n;
  const { entity } = useSession();
  const { say } = useToast();
  const e = entity('person')!;
  const [mode, setMode] = useState<'new' | 'old'>('new');
  const [existing, setExisting] = useState<{ id: number; title: string } | null>(null);
  const [work, setWork] = useState<Work>(() => emptyWork(e));
  const [error, setError] = useState<ErrorInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = error?.fields ?? {};

  const save = async () => {
    if (mode === 'old' && !existing)
      return setError({ code: 'invalid', fields: { existing_id: 'required' } });
    setBusy(true);
    try {
      const all = toData(e, work.data);
      await api.post<Schemas['CmsRelative']>('/tree/relative', {
        person_id: person.id,
        relation,
        existing_id: mode === 'old' ? existing!.id : 0,
        // остальное (род, село) сервер возьмёт у того, к кому добавляем
        new: mode === 'new' ? Object.fromEntries(NEW_FIELDS.map((k) => [k, all[k]])) : null,
        fact: settleFact(work.fact, work.citations.length),
        citations: work.citations,
      });
      say(t('tree.added', { name: mode === 'old' ? existing!.title : String(work.data.name_az) }));
      props.onDone();
    } catch (x) {
      setError(infoOf(x));
      setBusy(false);
    }
  };
  return (
    <Dialog title={t(`tree.title.${relation}`, { name: person.name })} onClose={props.onClose}>
      {error && (
        <Note kind="bad" live>
          <p>{linkError(i18n, error, relation)}</p>
        </Note>
      )}
      <Radios
        name="mode"
        value={mode}
        onChange={(v) => {
          setMode(v as 'new' | 'old');
          setError(null);
        }}
        options={[
          { value: 'new', label: t('tree.new') },
          { value: 'old', label: t('tree.old') },
        ]}
      />
      {mode === 'new' ? (
        <EntityFields
          entity={e}
          only={NEW_FIELDS}
          form={work.data}
          labels={{}}
          errors={fields}
          onChange={(name, v) => setWork((w) => ({ ...w, data: { ...w.data, [name]: v } }))}
        />
      ) : (
        <Field
          label={t('tree.find')}
          help={t('tree.findHelp')}
          error={fields.existing_id && i18n.err(fields.existing_id)}
        >
          {(p) => (
            <RefPicker
              control={p}
              entity="person"
              value={existing?.id ?? null}
              label={existing?.title ?? ''}
              exclude={person.id}
              onChange={(id, title) => setExisting(id ? { id, title } : null)}
            />
          )}
        </Field>
      )}
      <details>
        <summary>{t('tree.source')}</summary>
        <Sources
          entity={undefined as Entity | undefined}
          citations={work.citations}
          fact={work.fact}
          error={fields.citations}
          onChange={(v) => setWork((w) => ({ ...w, ...v }))}
        />
      </details>
      <div className="row end">
        <Btn onClick={props.onClose}>{t('cancel')}</Btn>
        <Btn kind="main" busy={busy} onClick={() => void save()}>
          {t(`tree.add.${relation}`)}
        </Btn>
      </div>
    </Dialog>
  );
}

/** Ошибка связи приходит к полю person_b, которого в этом окне нет: показываем её сверху. */
function linkError(i18n: I18n, info: ErrorInfo, relation: Relation): string {
  const code = info.fields?.person_b;
  if (code === 'born_before_parent')
    return i18n.t(relation === 'parent' ? 'tree.err.parentYounger' : 'tree.err.childOlder');
  return code ? i18n.err(code) : errorText(i18n, info);
}
