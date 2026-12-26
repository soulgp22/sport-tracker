import { parse } from '@babel/parser';
import traverse from '@babel/traverse';
import type { JSXOpeningElement } from '@babel/types';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Un bouton qui ne contient qu'une icône est annoncé « bouton » par TalkBack,
 * sans dire ce qu'il fait. 31 boutons étaient dans ce cas (audit 2026-12-26),
 * dont tous les retours : chacun doit porter un `accessibilityLabel`, ou
 * `accessible={false}` pour un simple fond de fenêtre.
 */
const TOUCHABLES = new Set(['TouchableOpacity', 'Pressable', 'TouchableHighlight']);
const TEXTS = new Set(['Text', 'AnimatedNumber']);

const nameOf = (element: JSXOpeningElement) =>
  element.name.type === 'JSXIdentifier' ? element.name.name : '';

function unnamedIconButtons(code: string): number[] {
  const lines: number[] = [];
  const ast = parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  traverse(ast, {
    JSXElement(element) {
      const opening = element.node.openingElement;
      if (!TOUCHABLES.has(nameOf(opening))) return;

      const named = opening.attributes.some(
        (attribute) =>
          attribute.type === 'JSXSpreadAttribute' ||
          attribute.name.name === 'accessibilityLabel' ||
          attribute.name.name === 'accessible'
      );
      let hasText = false;
      let hasIcon = false;
      element.traverse({
        JSXOpeningElement(child) {
          if (child.node === opening) return;
          if (TEXTS.has(nameOf(child.node))) hasText = true;
          if (nameOf(child.node) === 'Ionicons' || nameOf(child.node) === 'Feather') hasIcon = true;
        },
      });
      const isBackdrop = element.node.children.length === 0;
      if (!named && !hasText && (hasIcon || isBackdrop)) lines.push(opening.loc?.start.line ?? 0);
    },
  });
  return lines;
}

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(file);
    return entry.name.endsWith('.tsx') ? [file] : [];
  });
}

describe('boutons à icône seule', () => {
  it('le contrôle repère bien un bouton sans nom', () => {
    const button = (props: string) => `const a = <TouchableOpacity ${props}><Ionicons name="x" /></TouchableOpacity>;`;
    expect(unnamedIconButtons(button('onPress={go}'))).toEqual([1]);
    expect(unnamedIconButtons(button('accessibilityLabel="Fermer"'))).toEqual([]);
  });

  it('chaque bouton de l’app a un nom pour les lecteurs d’écran', () => {
    const root = path.join(__dirname, '..', '..');
    const files = sourceFiles(root);
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.flatMap((file) =>
      unnamedIconButtons(fs.readFileSync(file, 'utf8')).map(
        (line) => `${path.relative(root, file)}:${line}`
      )
    );
    expect(offenders).toEqual([]);
  });
});
