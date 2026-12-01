import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Bold, Heading, Italic, List, ListOrdered } from 'lucide-react';
import { FieldError, FieldLabel } from './AccountFields';

type Format = 'bold' | 'italic' | 'heading' | 'bullets' | 'numbers';
type TextSelection = { value: string; start: number; end: number };

const tools = [
  { format: 'bold', label: 'Negrito', icon: Bold },
  { format: 'italic', label: 'Itálico', icon: Italic },
  { format: 'heading', label: 'Título', icon: Heading },
  { format: 'bullets', label: 'Lista com marcadores', icon: List },
  { format: 'numbers', label: 'Lista numerada', icon: ListOrdered },
] as const;

const blockPrefix = /^\s*(?:#{1,3}|[-+*]|\d+\.)[ \t]+/;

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
  let firstMarkerLength = 0;
  let number = 1;
  const updated = lines.map((line, index) => {
    if (!line.trim() && lines.length > 1) return line;
    const marker = format === 'heading' ? '# ' : format === 'bullets' ? '- ' : `${number++}. `;
    if (index === 0) firstMarkerLength = marker.length;
    return marker + line.replace(blockPrefix, '');
  });
  const replacement = updated.join('\n');
  const newStart = Math.max(firstLine + firstMarkerLength, start + updated[0].length - lines[0].length);
  return {
    value: value.slice(0, firstLine) + replacement + value.slice(lastLine),
    start: newStart,
    end: Math.max(newStart, end + replacement.length - (lastLine - firstLine)),
  };
}

function inline(text: string): ReactNode[] {
  const elements: ReactNode[] = [];
  const syntax = /(?<![\\*])(\*{1,3})([^*\s](?:[^*\n]*?[^*\s])?)\1(?!\*)/g;
  let cursor = 0;
  for (const match of text.matchAll(syntax)) {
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

type TextBlock = { type: 'paragraph' | 'bullets' | 'numbers'; start?: number; lines: string[] };
type Block = TextBlock | { type: 'heading'; level: 1 | 2 | 3; text: string };

function getBlocks(value: string): Block[] {
  const blocks: Block[] = [];
  let current: TextBlock | undefined;

  for (const line of value.split(/\r?\n/)) {
    if (!line.trim()) {
      current = undefined;
      continue;
    }

    const heading = /^(#{1,3})[ \t]+(.+)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length as 1 | 2 | 3, text: heading[2] });
      current = undefined;
      continue;
    }

    const numbered = /^\s*(\d{1,9})\.[ \t]+(.+)$/.exec(line);
    const bullet = /^\s*[-+*][ \t]+(.+)$/.exec(line);
    const type = numbered ? 'numbers' : bullet ? 'bullets' : 'paragraph';
    if (!current || current.type !== type) {
      current = { type, start: numbered ? Number(numbered[1]) : undefined, lines: [] };
      blocks.push(current);
    }
    current.lines.push(numbered?.[2] ?? bullet?.[1] ?? line);
  }

  return blocks;
}

const headingTags = ['h3', 'h4', 'h5', 'h6'] as const;

export function FormattedRuleText({ value, className = '', baseHeading = 4 }: {
  value: string; className?: string; baseHeading?: 3 | 4;
}) {
  return (
    <div className={`rules-rich-text ${className}`}>
      {getBlocks(value).map((block, index) => {
        if (block.type === 'heading') {
          const HeadingTag = headingTags[baseHeading + block.level - 4];
          return <HeadingTag key={index}>{inline(block.text)}</HeadingTag>;
        }
        if (block.type === 'paragraph') return <p key={index}>{inline(block.lines.join('\n'))}</p>;

        const ListTag = block.type === 'numbers' ? 'ol' : 'ul';
        return (
          <ListTag key={index} start={block.start}>
            {block.lines.map((line, position) => <li key={position}>{inline(line)}</li>)}
          </ListTag>
        );
      })}
    </div>
  );
}

type RuleTextEditorProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  rows: number;
  id?: string;
  required?: boolean;
  autoFocus?: boolean;
  error?: string;
  onBlur?: () => void;
};

export function RuleTextEditor({ label, value, onChange, maxLength, rows, id, required, autoFocus, error, onBlur }: RuleTextEditorProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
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
    if (next.value.length > maxLength) {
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
      <textarea ref={textarea} id={fieldId} required={required} autoFocus={autoFocus} rows={rows}
        maxLength={maxLength} value={value} onBlur={onBlur} aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${fieldId}-error` : undefined}
        onChange={(event) => { setMessage(''); onChange(event.target.value); }} />
      <FieldError id={`${fieldId}-error`} error={error} />
      {message && <p className="rules-editor__error" role="status">{message}</p>}
      <details className="rules-text-editor__preview">
        <summary>Pré-visualizar formatação</summary>
        {value.trim() ? <FormattedRuleText value={value} /> : <p>Ainda não há texto para apresentar.</p>}
      </details>
    </div>
  );
}
