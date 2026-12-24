import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  Bold,
  Heading2,
  Heading3,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Quote,
  Redo2,
  Undo2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { Btn, Dialog } from './base';
import { TextField, type ControlProps } from './Field';

interface Props {
  value: string;
  onChange: (html: string) => void;
  label: string;
  control: ControlProps;
}

// оставлено только то, что пропускает сервер (app.Sanitize)
const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    code: false,
    codeBlock: false,
    strike: false,
    underline: false,
    link: { openOnClick: false, autolink: false, HTMLAttributes: { target: null, rel: null } },
  }),
];

export default function RichText({ value, onChange, label, control }: Props) {
  const { t } = useI18n();
  const last = useRef(value);
  const [link, setLink] = useState<string | null>(null);
  const editor = useEditor({
    extensions,
    content: value,
    injectCSS: false,
    editorProps: {
      attributes: {
        id: control.id,
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        ...(control['aria-describedby'] ? { 'aria-describedby': control['aria-describedby'] } : {}),
      },
    },
    onUpdate: ({ editor: e }) => {
      last.current = e.isEmpty ? '' : e.getHTML();
      onChange(last.current);
    },
  });
  // текст сменился снаружи: сохранение, возврат версии, конфликт
  useEffect(() => {
    if (!editor || value === last.current) return;
    last.current = value;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e?.isActive('bold') ?? false,
      italic: e?.isActive('italic') ?? false,
      h2: e?.isActive('heading', { level: 2 }) ?? false,
      h3: e?.isActive('heading', { level: 3 }) ?? false,
      ul: e?.isActive('bulletList') ?? false,
      ol: e?.isActive('orderedList') ?? false,
      quote: e?.isActive('blockquote') ?? false,
      link: e?.isActive('link') ?? false,
      undo: e?.can().undo() ?? false,
      redo: e?.can().redo() ?? false,
    }),
  });
  if (!editor || !on) return null;
  const run = () => editor.chain().focus();
  const toggles = [
    { icon: Bold, name: t('rich.bold'), on: on.bold, run: () => run().toggleBold().run() },
    { icon: Italic, name: t('rich.italic'), on: on.italic, run: () => run().toggleItalic().run() },
    { icon: Heading2, name: t('rich.h2'), on: on.h2, run: () => run().toggleHeading({ level: 2 }).run() },
    { icon: Heading3, name: t('rich.h3'), on: on.h3, run: () => run().toggleHeading({ level: 3 }).run() },
    { icon: List, name: t('rich.ul'), on: on.ul, run: () => run().toggleBulletList().run() },
    { icon: ListOrdered, name: t('rich.ol'), on: on.ol, run: () => run().toggleOrderedList().run() },
    { icon: Quote, name: t('rich.quote'), on: on.quote, run: () => run().toggleBlockquote().run() },
    {
      icon: LinkIcon,
      name: t('rich.link'),
      on: on.link,
      run: () => setLink(String(editor.getAttributes('link').href ?? '')),
    },
  ];
  const saveLink = () => {
    const href = link!.trim();
    setLink(null);
    const chain = run().extendMarkRange('link');
    if (!href) return void chain.unsetLink().run();
    // «site.az» без https вёл бы на страницу внутри нашего сайта
    const url = /^(https?:|mailto:|\/)/.test(href) ? href : `https://${href}`;
    if (editor.state.selection.empty && !on.link)
      run()
        .insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href: url } }] })
        .run();
    else chain.setLink({ href: url }).run();
  };
  return (
    <div className="rich">
      <div className="rich-bar" role="toolbar" aria-label={t('rich.bar')}>
        {toggles.map((b) => (
          <Btn key={b.name} kind="quiet" icon={b.icon} aria-pressed={b.on} onClick={b.run}>
            {b.name}
          </Btn>
        ))}
        <Btn kind="quiet" icon={Undo2} disabled={!on.undo} onClick={() => run().undo().run()}>
          {t('rich.undo')}
        </Btn>
        <Btn kind="quiet" icon={Redo2} disabled={!on.redo} onClick={() => run().redo().run()}>
          {t('rich.redo')}
        </Btn>
      </div>
      <EditorContent editor={editor} className="rich-text" />
      {link !== null && (
        <Dialog title={t('rich.link')} onClose={() => setLink(null)}>
          <TextField label={t('rich.linkUrl')} help={t('rich.linkHelp')} value={link} onChange={setLink} />
          <div className="row end">
            <Btn onClick={() => setLink(null)}>{t('cancel')}</Btn>
            <Btn kind="main" onClick={saveLink}>
              {t('done')}
            </Btn>
          </div>
        </Dialog>
      )}
    </div>
  );
}
