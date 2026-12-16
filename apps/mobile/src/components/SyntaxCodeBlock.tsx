import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { CodeLanguage } from '@xclip/shared';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

export interface SyntaxCodeBlockProps {
  code: string;
  language?: CodeLanguage;
  maxLines?: number;
  accentColor: string;
}

interface Token {
  text: string;
  kind: 'plain' | 'keyword' | 'string' | 'number' | 'comment';
}

const KEYWORD_SET = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'import',
  'export',
  'from',
  'async',
  'await',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'type',
  'interface',
  'class',
  'struct',
  'func',
  'def',
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'UPDATE',
  'DELETE',
  'JOIN',
  'true',
  'false',
  'null',
  'nil',
  'None',
  'public',
  'private',
  'final',
  'try',
  'catch',
  'throw',
]);

function tokenizeLine(line: string): Token[] {
  const tokens: Token[] = [];
  const regex =
    /(\/\/.*$|#.*$|--.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_][A-Za-z0-9_]*)\b/gm;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ text: line.slice(lastIndex, match.index), kind: 'plain' });
    }
    if (match[1]) {
      tokens.push({ text: match[1], kind: 'comment' });
    } else if (match[2]) {
      tokens.push({ text: match[2], kind: 'string' });
    } else if (match[3]) {
      tokens.push({ text: match[3], kind: 'number' });
    } else if (match[4]) {
      tokens.push({
        text: match[4],
        kind: KEYWORD_SET.has(match[4]) ? 'keyword' : 'plain',
      });
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex), kind: 'plain' });
  }
  return tokens;
}

export function SyntaxCodeBlock({
  code,
  language,
  maxLines = 6,
  accentColor,
}: SyntaxCodeBlockProps) {
  const displayLines = useMemo(() => {
    const rawLines = code.replace(/\r\n/g, '\n').split('\n');
    const sliced = maxLines > 0 ? rawLines.slice(0, maxLines) : rawLines;
    return {
      lines: sliced.map(tokenizeLine),
      truncated: maxLines > 0 && rawLines.length > maxLines,
      extraCount: maxLines > 0 ? Math.max(0, rawLines.length - maxLines) : 0,
    };
  }, [code, maxLines]);

  return (
    <View style={styles.container}>
      {language ? (
        <View style={styles.langRow}>
          <Text style={[styles.langText, { color: accentColor }]}>
            {language.toUpperCase()}
          </Text>
        </View>
      ) : null}
      <View style={styles.codeBody}>
        {displayLines.lines.map((tokens, lineIndex) => (
          <Text key={lineIndex} style={styles.codeLine} numberOfLines={1}>
            {tokens.length === 0 ? ' ' : null}
            {tokens.map((tok, tokIdx) => (
              <Text
                key={tokIdx}
                style={
                  tok.kind === 'keyword'
                    ? { color: accentColor, fontWeight: '600' }
                    : tok.kind === 'string'
                      ? styles.tokString
                      : tok.kind === 'number'
                        ? styles.tokNumber
                        : tok.kind === 'comment'
                          ? styles.tokComment
                          : styles.tokPlain
                }
              >
                {tok.text}
              </Text>
            ))}
          </Text>
        ))}
        {displayLines.truncated ? (
          <Text style={styles.moreText}>+{displayLines.extraCount} more lines</Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: RADII.sm,
    backgroundColor: 'rgba(4, 4, 8, 0.88)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: 4,
  },
  langRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  langText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    fontFamily: FONTS.mono,
  },
  codeBody: {
    gap: 2,
  },
  codeLine: {
    fontFamily: FONTS.mono,
    fontSize: 12,
    lineHeight: 17,
  },
  tokPlain: {
    color: '#E6EAF4',
  },
  tokString: {
    color: '#6EE7B7',
  },
  tokNumber: {
    color: '#FBBF24',
  },
  tokComment: {
    color: 'rgba(242, 244, 252, 0.42)',
  },
  moreText: {
    color: OLED.textTertiary,
    fontSize: 11,
    marginTop: 4,
    fontFamily: FONTS.mono,
  },
});
