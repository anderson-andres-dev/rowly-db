import type { EditorPalette } from './palettes';

// La unica tabla de como se pinta cada cosa del SQL. La leen el editor
// (codemirrorTheme.ts), las vistas de solo lectura (theme.ts la pasa a
// variables CSS que usa styles/syntax.css) y los reportes exportados.
//
// Con `emphasis` en la paleta:
// - Negrita: solo las palabras que arman la sentencia (SELECT, JOIN, AS,
//   DEFAULT…). Los operadores escritos como palabra (AND, LIKE, IN) llevan el
//   mismo color en peso normal.
// - Cursiva: solo las funciones llamadas, del motor o propias, y los
//   comentarios.
// - Nombres, textos, numeros, parametros y tipos: nunca.

export type SyntaxRole =
	| 'keyword'
	| 'wordOperator'
	| 'function'
	| 'builtin'
	| 'type'
	| 'constant'
	| 'parameter'
	| 'string'
	| 'number'
	| 'comment'
	| 'punctuation'
	| 'table'
	| 'column'
	| 'qualifier';

export interface SyntaxStyle {
	// Sin color, el texto queda como si no tuviera rol.
	color?: string;
	bold?: boolean;
	italic?: boolean;
}

// La clase de cada rol fuera de CodeMirror (editor/highlight.ts).
export const SYNTAX_CLASSES: Record<SyntaxRole, string> = {
	keyword: 's-kw',
	wordOperator: 's-op',
	function: 's-fn',
	builtin: 's-bi',
	type: 's-type',
	constant: 's-con',
	parameter: 's-par',
	string: 's-str',
	number: 's-num',
	comment: 's-com',
	punctuation: 's-pun',
	table: 's-tab',
	column: 's-col',
	qualifier: 's-ali'
};

export function syntaxStyles(palette: EditorPalette): Record<SyntaxRole, SyntaxStyle> {
	const emphasis = palette.emphasis === true;
	return {
		keyword: { color: palette.keyword, bold: emphasis },
		wordOperator: { color: palette.wordOperator ?? palette.keyword },
		// Los temas sin `emphasis` solo distinguen las funciones del motor.
		function: { color: emphasis ? palette.function : undefined, italic: emphasis },
		builtin: { color: palette.builtin, italic: emphasis },
		type: { color: palette.type ?? palette.keyword },
		constant: { color: palette.constant },
		parameter: { color: palette.parameter },
		string: { color: palette.string },
		number: { color: palette.number },
		comment: { color: palette.comment, italic: emphasis },
		punctuation: { color: palette.punctuation },
		table: { color: palette.table },
		column: { color: palette.column },
		qualifier: { color: palette.qualifier }
	};
}

// Las reglas como texto CSS, para un documento suelto (report/export.ts).
export function syntaxCss(palette: EditorPalette): string {
	return Object.entries(syntaxStyles(palette))
		.filter(([, style]) => style.color)
		.map(([role, { color, bold, italic }]) =>
			`.${SYNTAX_CLASSES[role as SyntaxRole]}{color:${color}${bold ? ';font-weight:600' : ''}${italic ? ';font-style:italic' : ''}}`
		)
		.join('');
}
