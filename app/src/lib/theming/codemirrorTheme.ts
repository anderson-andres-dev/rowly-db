import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { sqlRoles, type RoleToken } from '$lib/editor/sqlRoles';
import type { EditorPalette, ColorScheme } from './palettes';
import { syntaxStyles, type SyntaxRole } from './syntaxStyles';

/**
 * Builds a CodeMirror theme extension (shell styling + syntax highlighting)
 * from a curated EditorPalette.
 *
 * The SQL grammar only tells keywords, types and literals apart. Tables,
 * columns, aliases and calls come from editor/sqlRoles.ts, and how each one
 * looks from syntaxStyles.ts. `palette.error` is only used by the execution
 * status marker (editor/executionMarker.ts).
 */
// En los temas claros y en los que piden `tokenChrome`: CodeMirror trae
// defaults pensados para un editor generico (banda azul en el margen de la
// linea activa, borde del margen, contorno punteado al enfocar, coincidencias
// en lima, panel de busqueda gris con botones con degradado, tooltips grises)
// que sobre la UI de Khipu se ven improvisados. Se resuelven con los tokens del shell
// (variables CSS) para que sigan al tema. Los oscuros de DataGrip y VS Code
// no reciben nada de esto a proposito: ya se ven como se quiere. One Dark,
// Dracula, Nord, Gruvbox y Solarized si, porque los grises por defecto
// desentonan con sus fondos de color.
const TOKEN_CHROME: Parameters<typeof EditorView.theme>[0] = {
	'.cm-gutters': {
		borderRight: 'none'
	},
	'.cm-activeLineGutter': {
		backgroundColor: 'transparent'
	},
	'&.cm-focused': {
		outline: 'none'
	},
	'.cm-selectionMatch': {
		backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)'
	},
	'&.cm-focused .cm-matchingBracket, .cm-matchingBracket': {
		backgroundColor: 'color-mix(in srgb, var(--accent) 18%, transparent)',
		outline: 'none'
	},
	'&.cm-focused .cm-nonmatchingBracket, .cm-nonmatchingBracket': {
		backgroundColor: 'color-mix(in srgb, var(--danger) 16%, transparent)'
	},
	'.cm-searchMatch': {
		backgroundColor: 'color-mix(in srgb, var(--warning) 26%, transparent)',
		outline: '1px solid color-mix(in srgb, var(--warning) 45%, transparent)'
	},
	'.cm-searchMatch.cm-searchMatch-selected': {
		backgroundColor: 'color-mix(in srgb, var(--accent) 24%, transparent)',
		outline: '1px solid color-mix(in srgb, var(--accent) 50%, transparent)'
	},
	'.cm-panels': {
		backgroundColor: 'var(--surface)',
		color: 'var(--text-primary)'
	},
	'.cm-panels.cm-panels-top': {
		borderBottom: '1px solid var(--border)'
	},
	'.cm-panels.cm-panels-bottom': {
		borderTop: '1px solid var(--border)'
	},
	'.cm-textfield': {
		border: '1px solid var(--control-border)',
		borderRadius: '4px',
		backgroundColor: 'var(--surface-elevated)',
		color: 'var(--text-primary)'
	},
	'.cm-textfield:focus': {
		outline: '1px solid var(--focus-ring)',
		borderColor: 'var(--focus-ring)'
	},
	'.cm-button': {
		border: '1px solid var(--control-border)',
		borderRadius: '4px',
		backgroundImage: 'none',
		backgroundColor: 'var(--surface-elevated)',
		color: 'var(--text-primary)'
	},
	'.cm-button:hover': {
		backgroundColor: 'var(--surface-hover)'
	},
	'.cm-button:active': {
		backgroundImage: 'none',
		backgroundColor: 'var(--surface-hover)'
	},
	'.cm-panel.cm-search [name=close]': {
		color: 'var(--text-secondary)'
	},
	'.cm-foldPlaceholder': {
		border: '1px solid var(--border)',
		backgroundColor: 'var(--surface-hover)',
		color: 'var(--text-secondary)'
	},
	'.cm-tooltip': {
		border: '1px solid var(--border)',
		backgroundColor: 'var(--surface-elevated)',
		color: 'var(--text-primary)'
	},
	'.cm-tooltip .cm-completionInfo': {
		border: '1px solid var(--border)',
		backgroundColor: 'var(--surface-elevated)'
	}
};

// La clase de cada rol en el editor. Las funciones del motor y las propias se
// distinguen porque algunos temas solo pintan las primeras.
const ROLE_CLASSES: Partial<Record<SyntaxRole, string>> = {
	keyword: 'cm-sqlKeyword',
	wordOperator: 'cm-sqlWordOperator',
	function: 'cm-sqlFunction',
	builtin: 'cm-sqlBuiltinCall',
	constant: 'cm-sqlConstant',
	parameter: 'cm-sqlParameter',
	type: 'cm-sqlType',
	table: 'cm-sqlTable',
	column: 'cm-sqlColumn',
	qualifier: 'cm-sqlQualifier',
	punctuation: 'cm-sqlPunctuation'
};

const roleMarks = new Map(
	Object.entries(ROLE_CLASSES).map(([role, name]) => [role as SyntaxRole, Decoration.mark({ class: name })])
);

const TOKEN_KINDS: Record<string, RoleToken['kind']> = {
	Keyword: 'word',
	Type: 'word',
	Builtin: 'word',
	Null: 'word',
	Bool: 'word',
	Identifier: 'word',
	QuotedIdentifier: 'quoted',
	SpecialVar: 'variable',
	String: 'string',
	Bytes: 'string',
	Number: 'number',
	Bits: 'number',
	Operator: 'symbol',
	Punctuation: 'symbol',
	Dot: 'symbol',
	'.': 'symbol',
	Semi: 'symbol',
	';': 'symbol',
	ParenL: 'symbol',
	'(': 'symbol',
	ParenR: 'symbol',
	')': 'symbol'
};

// Cuanto se lee hacia atras para saber donde cae lo visible dentro de una
// sentencia larga.
const LOOK_BEHIND = 10_000;

function findWordClasses(view: EditorView): DecorationSet {
	const builder = new RangeSetBuilder<Decoration>();
	const { state } = view;
	const tree = syntaxTree(state);
	let done = 0;
	for (const { from, to } of view.visibleRanges) {
		// Desde el principio de la sentencia: una tabla se reconoce por su FROM.
		let start = from;
		for (let node = tree.resolveInner(from, 1); node.parent; node = node.parent) start = Math.min(start, node.from);
		start = Math.max(start, from - LOOK_BEHIND);
		const tokens: RoleToken[] = [];
		tree.iterate({
			from: start,
			to,
			enter(node) {
				const kind = TOKEN_KINDS[node.name];
				if (!kind || node.from < start) return;
				const text = state.doc.sliceString(node.from, node.to);
				tokens.push({
					kind,
					text: kind === 'word' ? text.toLowerCase() : text,
					from: node.from,
					to: node.to,
					known: node.name === 'Type' ? 'type' : node.name === 'Identifier' ? undefined : 'keyword'
				});
			}
		});
		const roles = sqlRoles(tokens);
		tokens.forEach((token, index) => {
			const role = roles[index];
			const mark = role && roleMarks.get(role);
			// De los signos, la gramatica solo deja sin color el punto y el ;.
			if (!mark || (role === 'punctuation' && token.text !== '.' && token.text !== ';') || token.to <= from || token.from < done) return;
			builder.add(token.from, token.to, mark);
			done = token.to;
		});
	}
	return builder.finish();
}

const wordClassHighlight = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;
		constructor(view: EditorView) {
			this.decorations = findWordClasses(view);
		}
		update(update: ViewUpdate) {
			if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
				this.decorations = findWordClasses(update.view);
			}
		}
	},
	{ decorations: (plugin) => plugin.decorations }
);

// Un tema por paleta y esquema, reutilizado. Cada EditorView.theme y cada
// HighlightStyle.define agrega sus reglas CSS al documento y no las quita
// nunca; cada pestaña monta su propio editor, asi que armar el tema de nuevo
// en cada una sumaba ~40 reglas por cambio de pestaña. Tras horas de uso
// eran decenas de miles, y cada recalculo de estilos (mover el sidebar,
// scrollear, pasar el mouse) se volvia mas lento. Con el mismo objeto,
// CodeMirror no vuelve a montar sus reglas.
const themes = new Map<string, Extension>();

export function buildCmTheme(palette: EditorPalette, scheme: ColorScheme): Extension {
	const key = `${scheme}\u0000${JSON.stringify(palette)}`;
	let theme = themes.get(key);
	if (!theme) {
		theme = createCmTheme(palette, scheme);
		themes.set(key, theme);
	}
	return theme;
}

function createCmTheme(palette: EditorPalette, scheme: ColorScheme): Extension {
	const themeExtension = EditorView.theme(
		{
			'&': {
				backgroundColor: palette.background,
				color: palette.foreground
			},
			'.cm-content': {
				caretColor: palette.caret
			},
			'.cm-gutters': {
				backgroundColor: palette.background,
				color: palette.lineNumber
			},
			'.cm-activeLineGutter': {
				color: palette.activeLineNumber
			},
			'.cm-activeLine': {
				// drawSelection pinta por debajo del contenido. Un fondo incluso
				// identico al del editor tapa la seleccion en la linea que contiene
				// el cursor (la cm-activeLine); transparente conserva la capa azul.
				backgroundColor: 'transparent !important'
			},
			'.cm-activeStatement': {
				width: 'max(calc(var(--cm-active-statement-width) + 0.5ch), calc(var(--cm-active-statement-measured, 0px) + 0.5ch))'
			},
			// El recuadro es un borde real por linea: con sombras, las esquinas
			// redondeadas se adelgazan donde se juntan dos lados.
			'.cm-activeStatement::before': {
				content: '""',
				position: 'absolute',
				inset: '0',
				border: `0 solid ${palette.activeStatement}`,
				borderWidth: '0 1px',
				pointerEvents: 'none'
			},
			'.cm-activeStatementStart::before': {
				borderTopWidth: '1px',
				borderTopLeftRadius: '4px',
				borderTopRightRadius: '4px'
			},
			'.cm-activeStatementEnd::before': {
				borderBottomWidth: '1px',
				borderBottomLeftRadius: '4px',
				borderBottomRightRadius: '4px'
			},
			// Marcador de la ultima ejecucion (editor/executionMarker.ts): la forma
			// del icono sale de sqlEditorIcons.css, el color de la paleta.
			'.cm-executionStatus-success': {
				backgroundColor: palette.success
			},
			'.cm-executionStatus-error': {
				backgroundColor: palette.error
			},
			'.cm-executionStatus-running': {
				backgroundColor: palette.lineNumber
			},
			'.cm-executionTime': {
				color: palette.comment,
				marginLeft: '2ch',
				fontSize: '0.85em',
				userSelect: 'none'
			},
			'.cm-cursor, .cm-dropCursor': {
				borderLeftColor: palette.caret
			},
			// CodeMirror define el color de seleccion por defecto (@codemirror/view)
			// con selectores muy especificos, entre ellos
			// "&dark.cm-focused > .cm-scroller > .cm-selectionLayer
			// .cm-selectionBackground" - misma cantidad de clases que un intento
			// de pisarlo con "&.cm-focused > .cm-scroller > .cm-selectionLayer
			// .cm-selectionBackground" propio, asi que el empate de especificidad
			// puede perderse igual segun el orden real de insercion de las hojas
			// de estilo. Con !important no hay ambiguedad posible.
			'.cm-selectionBackground': {
				backgroundColor: palette.selection + ' !important'
			},
			'&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
				backgroundColor: palette.selection + ' !important'
			}
		},
		{ dark: scheme === 'dark' }
	);

	const styles = syntaxStyles(palette);
	const highlightStyle = HighlightStyle.define([
		{ tag: tags.keyword, color: palette.keyword },
		{ tag: tags.typeName, color: palette.type ?? palette.keyword },
		{ tag: tags.string, color: palette.string },
		{ tag: tags.number, color: palette.number },
		{
			tag: [tags.lineComment, tags.blockComment],
			color: palette.comment,
			...(styles.comment.italic ? { fontStyle: 'italic' } : {})
		},
		{ tag: [tags.bool, tags.null], color: palette.constant },
		...(palette.builtin ? [{ tag: tags.standard(tags.name), color: palette.builtin }] : []),
		...(palette.operator ? [{ tag: tags.operator, color: palette.operator }] : []),
		...(palette.punctuation ? [{ tag: [tags.punctuation, tags.paren], color: palette.punctuation }] : [])
	]);

	const tokenChrome = scheme === 'light' || palette.tokenChrome ? [EditorView.theme(TOKEN_CHROME)] : [];

	// Un rol sin estilo en la paleta no pinta nada: queda el color de la
	// gramatica.
	const wordClassColors: Parameters<typeof EditorView.theme>[0] = {};
	for (const [role, name] of Object.entries(ROLE_CLASSES) as [SyntaxRole, string][]) {
		const { color, bold, italic } = styles[role];
		if (!color) continue;
		wordClassColors[`.${name}, .${name} *`] = {
			color,
			...(bold ? { fontWeight: '600' } : {}),
			...(italic ? { fontStyle: 'italic' } : {})
		};
	}
	// Dentro de un comentario en cursiva, lo enfatizado va recto.
	if (styles.comment.italic) {
		wordClassColors['.cm-comment-emphasis, .cm-comment-emphasis *'] = { fontStyle: 'normal' };
	}
	const wordClasses = palette.builtin || palette.wordOperator || palette.emphasis
		? [wordClassHighlight, EditorView.theme(wordClassColors)]
		: [];

	return [themeExtension, ...tokenChrome, syntaxHighlighting(highlightStyle), ...wordClasses];
}
