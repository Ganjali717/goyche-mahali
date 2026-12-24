import {
  BookOpen,
  CaseSensitive,
  Inbox,
  Languages,
  Palette,
  PanelTop,
  Phone,
  Signpost,
  Upload,
  FileText,
  History,
  House,
  Image,
  Landmark,
  Library,
  MapPin,
  Mountain,
  Network,
  Route,
  ScrollText,
  Signature,
  Users,
  UserCog,
  UsersRound,
  Link2,
  CalendarDays,
  type LucideIcon,
} from 'lucide-react';
import { lazy, type ComponentType } from 'react';
import type { Key } from './i18n';

/** Порядок разделов меню. Материалы встают в них сами по полю group из /schema. */
export const GROUPS = ['yer', 'insan', 'tarix', 'medeniyyet', 'media', 'menbe', 'sayt', 'idare'] as const;
export type Group = (typeof GROUPS)[number];

export const ENTITY_ICONS: Record<string, LucideIcon> = {
  rayon: Mountain,
  village: MapPin,
  village_name: Signature,
  place: Landmark,
  person: Users,
  family: UsersRound,
  kinship: Link2,
  event: CalendarDays,
  document: ScrollText,
  migration: Route,
  article: BookOpen,
  dialect_word: FileText,
  media: Image,
  source: Library,
  page: FileText,
};

interface Extra {
  path: string;
  label: Key;
  icon: LucideIcon;
  /** Нет раздела: пункт стоит над всеми. */
  group?: Group;
  perm: string;
  page: ComponentType;
}

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));

/**
 * Экраны, которых нет в /schema. Новый экран это одна запись здесь:
 * отсюда берутся и маршрут, и пункт меню, и право.
 */
export const EXTRAS: Extra[] = [
  {
    path: '/',
    label: 'nav.home',
    icon: House,
    perm: 'content.read',
    page: page(() => import('./pages/home'), 'HomePage'),
  },
  {
    path: '/submissions',
    label: 'nav.submissions',
    icon: Inbox,
    perm: 'submissions',
    page: page(() => import('./pages/submissions'), 'SubmissionsPage'),
  },
  {
    path: '/translations',
    label: 'nav.translations',
    icon: Languages,
    perm: 'translate',
    page: page(() => import('./pages/translations'), 'TranslationsPage'),
  },
  {
    path: '/tree',
    label: 'nav.tree',
    icon: Network,
    group: 'insan',
    perm: 'content.read',
    page: page(() => import('./pages/tree'), 'TreePage'),
  },
  {
    path: '/upload',
    label: 'nav.upload',
    icon: Upload,
    group: 'media',
    perm: 'media.write',
    page: page(() => import('./pages/upload'), 'UploadPage'),
  },
  {
    path: '/menu',
    label: 'nav.menu',
    icon: PanelTop,
    group: 'sayt',
    perm: 'site',
    page: page(() => import('./pages/site'), 'MenuPage'),
  },
  {
    path: '/texts',
    label: 'nav.texts',
    icon: CaseSensitive,
    group: 'sayt',
    perm: 'pages',
    page: page(() => import('./pages/texts'), 'TextsPage'),
  },
  {
    path: '/theme',
    label: 'nav.theme',
    icon: Palette,
    group: 'sayt',
    perm: 'site',
    page: page(() => import('./pages/site'), 'ThemePage'),
  },
  {
    path: '/contacts',
    label: 'nav.contacts',
    icon: Phone,
    group: 'sayt',
    perm: 'site',
    page: page(() => import('./pages/site'), 'ContactsPage'),
  },
  {
    path: '/redirects',
    label: 'nav.redirects',
    icon: Signpost,
    group: 'sayt',
    perm: 'site',
    page: page(() => import('./pages/site'), 'RedirectsPage'),
  },
  {
    path: '/users',
    label: 'nav.users',
    icon: UserCog,
    group: 'idare',
    perm: 'users',
    page: page(() => import('./pages/users'), 'UsersPage'),
  },
  {
    path: '/audit',
    label: 'nav.audit',
    icon: History,
    group: 'idare',
    perm: 'audit',
    page: page(() => import('./pages/audit'), 'AuditPage'),
  },
];
