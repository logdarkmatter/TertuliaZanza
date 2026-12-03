import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Bold, Heading, IndentDecrease, IndentIncrease, Italic, List, ListOrdered } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';

type Format = 'bold' | 'italic' | 'heading' | 'bullets' | 'numbers' | 'indent' | 'outdent';
type TextSelection = { value: string; start: number; end: number };

const tools = [
  { format: 'bold', label: 'Negrito', icon: Bold },
  { format: 'italic', label: 'Itálico', icon: Italic },
  { format: 'heading', label: 'Título', icon: Heading },
  { format: 'bullets', label: 'Lista com marcadores', icon: List },
  { format: 'numbers', label: 'Lista numerada', icon: ListOrdered },
  { format: 'indent', label: 'Aumentar recuo', icon: IndentIncrease },
  { format: 'outdent', label: 'Diminuir recuo', icon: IndentDecrease },
] as const;

const blockPrefix = /^[ \t]*(?:#{1,6}|[-+*]|\d+\.)[ \t]+/;
const leadingWhitespace = /^[ \t]*/;
const inlineMarkup = /(?<![\\*])(\*{1,3})([^*\s](?:[^*\n]*?[^*\s])?)\1(?!\*)/g;

function indentWidth(indent: string) {
  return indent.replace(/\t/g, '    ').length;
}

function formatSelection({ value, start, end }: TextSelection, format: Format): TextSelection {
  if (format === 'bold' || format === 'italic') {
    const marker = format === 'bold' ? '**' : '*';
    const selected = value.slice(start, end);
    if (!selected || !selected.includes('\n')) {
      const first = selected.search(/\S/);
      const openAt = first < 0 ? start : start + first;
      const closeAt = first < 0 ? end : start + selected.trimEnd().length;
      const before = /\*+$/.exec(value.slice(0, openAt))?.[0].length ?? 0;
      const after = /^\*+/.exec(value.slice(closeAt))?.[0].length ?? 0;
      const remove = before === after && before <= 3 && (format === 'bold' ? before >= 2 : before % 2 === 1);
      if (remove) {
        return {
          value: value.slice(0, openAt - marker.length) + value.slice(openAt, closeAt) + value.slice(closeAt + marker.length),
          start: openAt - marker.length,
          end: closeAt - marker.length,
        };
      }
      return {
        value: `${value.slice(0, openAt)}${marker}${value.slice(openAt, closeAt)}${marker}${value.slice(closeAt)}`,
        start: openAt + marker.length,
        end: closeAt + marker.length,
      };
    }

    const wrapped = selected.split('\n').map((line) => {
      const content = line.trim();
      return content ? line.replace(content, () => `${marker}${content}${marker}`) : line;
    }).join('\n');
    return { value: value.slice(0, start) + wrapped + value.slice(end), start, end: start + wrapped.length };
  }

  const firstLine = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
  const lastLineOffset = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nextLine = value.indexOf('\n', lastLineOffset);
  const lastLine = nextLine < 0 ? value.length : nextLine;
  const lines = value.slice(firstLine, lastLine).split('\n');
  const numbers = new Map<number, number>();
  const updated = lines.map((line) => {
    if (format === 'indent') return line.trim() ? `    ${line}` : line;
    if (format === 'outdent') return line.replace(/^(?:\t| {1,4})/, '');
    if (!line.trim() && lines.length > 1) return line;

    const indent = line.match(leadingWhitespace)?.[0] ?? '';
    const content = line.slice(line.match(blockPrefix)?.[0].length ?? indent.length);
    if (format === 'heading') return `# ${content}`;
    if (format === 'bullets') return `${indent}- ${content}`;

    const depth = indentWidth(indent);
    for (const previousDepth of numbers.keys()) {
      if (previousDepth > depth) numbers.delete(previousDepth);
    }
    const number = (numbers.get(depth) ?? 0) + 1;
    numbers.set(depth, number);
    return `${indent}${number}. ${content}`;
  });
  const replacement = updated.join('\n');
  const firstPrefix = updated[0].match(blockPrefix) ?? updated[0].match(leadingWhitespace);
  const newStart = Math.max(firstLine + (firstPrefix?.[0].length ?? 0), start + updated[0].length - lines[0].length);
  return {
    value: value.slice(0, firstLine) + replacement + value.slice(lastLine),
    start: newStart,
    end: Math.max(newStart, end + replacement.length - (lastLine - firstLine)),
  };
}

function inline(text: string): ReactNode[] {
  const elements: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(inlineMarkup)) {
    const [token, marks, content] = match;
    const index = match.index;
    if (index > cursor) elements.push(text.slice(cursor, index));
    switch (marks.length) {
      case 3: elements.push(<strong key={index}><em>{content}</em></strong>); break;
      case 2: elements.push(<strong key={index}>{content}</strong>); break;
      default: elements.push(<em key={index}>{content}</em>);
    }
    cursor = index + token.length;
  }
  if (cursor < text.length) elements.push(text.slice(cursor));
  return elements;
}

type Paragraph = { type: 'paragraph'; lines: string[] };
type ListBlock = { type: 'bullets' | 'numbers'; start?: number; items: ListItem[] };
type ListItem = { text: string; children: ListBlock[] };
type Block = Paragraph | ListBlock | { type: 'heading'; level: number; text: string };

function getBlocks(value: string): Block[] {
  const blocks: Block[] = [];
  const levels: { depth: number; list: ListBlock }[] = [];
  let paragraph: Paragraph | undefined;
  let separated = false;

  for (const line of value.split(/\r?\n/)) {
    if (!line.trim()) {
      paragraph = undefined;
      separated = true;
      continue;
    }

    const heading = /^(#{1,6})[ \t]+(.+)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] });
      levels.length = 0;
      paragraph = undefined;
      continue;
    }

    const marker = /^([ \t]*)(?:(\d{1,9})\.|[-+*])[ \t]+(.+)$/.exec(line);
    if (!marker) {
      levels.length = 0;
      if (!paragraph) {
        paragraph = { type: 'paragraph', lines: [] };
        blocks.push(paragraph);
      }
      paragraph.lines.push(line);
      continue;
    }

    paragraph = undefined;
    const [, indent, number, text] = marker;
    const depth = indentWidth(indent);
    const type = number === undefined ? 'bullets' : 'numbers';
    const newRootList = separated && levels.length === 1 && levels[0].depth === depth;
    separated = false;
    while (levels.length && levels[levels.length - 1].depth > depth) levels.pop();
    const current = levels.at(-1);
    if (current?.depth === depth && current.list.type === type && !newRootList) {
      current.list.items.push({ text, children: [] });
      continue;
    }

    if (current?.depth === depth) levels.pop();
    const list: ListBlock = { type, start: number === undefined ? undefined : Number(number), items: [{ text, children: [] }] };
    const parent = levels.at(-1)?.list.items.at(-1);
    if (parent) parent.children.push(list);
    else blocks.push(list);
    levels.push({ depth, list });
  }

  return blocks;
}

const headingTags = ['h3', 'h4', 'h5', 'h6'] as const;

function getListText(list: ListBlock): string[] {
  return list.items.flatMap(({ text, children }) => [text, ...children.flatMap(getListText)]);
}

export function getPlainRuleText(value: string) {
  return getBlocks(value).flatMap((block) => {
    if (block.type === 'paragraph') return block.lines;
    if (block.type === 'heading') return [block.text];
    return getListText(block);
  }).map((line) => line.replace(inlineMarkup, '$2').trim()).join(' ');
}

function FormattedList({ list }: { list: ListBlock }) {
  const ListTag = list.type === 'numbers' ? 'ol' : 'ul';
  return <ListTag start={list.start}>
    {list.items.map((item, index) => <li key={index}>{inline(item.text)}
      {item.children.map((child, position) => <FormattedList key={position} list={child} />)}
    </li>)}
  </ListTag>;
}

export function FormattedRuleText({ value, className = '', baseHeading = 4 }: {
  value: string; className?: string; baseHeading?: 3 | 4 | 5;
}) {
  return (
    <div className={`rules-rich-text ${className}`}>
      {getBlocks(value).map((block, index) => {
        if (block.type === 'heading') {
          const HeadingTag = headingTags[Math.min(baseHeading + block.level - 4, headingTags.length - 1)];
          return <HeadingTag key={index}>{inline(block.text)}</HeadingTag>;
        }
        if (block.type === 'paragraph') return <p key={index}>{inline(block.lines.join('\n'))}</p>;

        return <FormattedList key={index} list={block} />;
      })}
    </div>
  );
}

type RuleTextEditorProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  rows: number;
  id?: string;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  showCharacterCount?: boolean;
  error?: string;
  onBlur?: () => void;
};

export function RuleTextEditor({ label, value, onChange, maxLength, rows, id, placeholder, required, autoFocus, showCharacterCount, error, onBlur }: RuleTextEditorProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const listHelpId = `${fieldId}-list-help`;
  const countId = `${fieldId}-length`;
  const hasCharacterCount = showCharacterCount && maxLength !== undefined;
  const descriptionIds = [listHelpId, hasCharacterCount && countId, error && `${fieldId}-error`].filter(Boolean).join(' ');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const selection = useRef<TextSelection | null>(null);
  const [message, setMessage] = useState('');

  useLayoutEffect(() => {
    const pending = selection.current;
    if (!pending) return;
    selection.current = null;
    textarea.current?.focus();
    textarea.current?.setSelectionRange(pending.start, pending.end);
  }, [value]);

  function apply(format: Format) {
    const field = textarea.current;
    if (!field) return;
    const next = formatSelection({ value, start: field.selectionStart, end: field.selectionEnd }, format);
    if (maxLength !== undefined && next.value.length > maxLength) {
      setMessage('Encurta o texto antes de aplicar esta formatação.');
      field.focus();
      return;
    }
    setMessage('');
    if (next.value === value) {
      field.focus();
      field.setSelectionRange(next.start, next.end);
      return;
    }
    selection.current = next;
    onChange(next.value);
  }

  return (
    <div className="rules-text-editor">
      <FieldLabel htmlFor={fieldId} required={required}>{label}</FieldLabel>
      <div className="rules-text-editor__tools" role="group" aria-label="Opções de formatação">
        {tools.map(({ format, label: toolLabel, icon: Icon }) => (
          <button key={format} type="button" title={toolLabel} aria-label={toolLabel} onClick={() => apply(format)}>
            <Icon size={17} aria-hidden="true" />
          </button>
        ))}
      </div>
      <p className="rules-text-editor__hint" id={listHelpId}>Para criar uma sublista, seleciona as linhas e usa «Aumentar recuo».</p>
      <textarea ref={textarea} id={fieldId} required={required} autoFocus={autoFocus} rows={rows}
        maxLength={maxLength} placeholder={placeholder} value={value} onBlur={onBlur} aria-invalid={error ? true : undefined}
        aria-describedby={descriptionIds}
        onChange={(event) => { setMessage(''); onChange(event.target.value); }} />
      {hasCharacterCount && <p id={countId} className="rules-text-editor__count">{value.length} / {maxLength} caracteres</p>}
      <FieldError id={`${fieldId}-error`} error={error} />
      {message && <p className="rules-editor__error" role="status">{message}</p>}
      <details className="rules-text-editor__preview">
        <summary>Pré-visualizar formatação</summary>
        {value.trim() ? <FormattedRuleText value={value} /> : <p>Ainda não há texto para apresentar.</p>}
      </details>
    </div>
  );
}
