/**
 * Cleans AI replies so TTS engines read natural Bengali instead of
 * Markdown/LaTeX syntax.
 */
export function stripMarkdownForSpeech(text: string): string {
  return text
    // Fenced code blocks: remove fence markers but keep readable content.
    .replace(/```[a-zA-Z0-9_+-]*\n?/g, " ")
    .replace(/```/g, " ")
    // Inline code: keep inner text.
    .replace(/`([^`]*)`/g, " $1 ")
    .replace(/`/g, " ")
    // Images and links: keep alt/label text only.
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, " $1 ")
    // Headings, blockquotes, list bullets, horizontal rules.
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*([-*_])\1{2,}\s*$/gm, " ")
    // Bold, italic and strikethrough markers.
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    // LaTeX display and inline delimiters.
    .replace(/\$\$([\s\S]*?)\$\$/g, " $1 ")
    .replace(/\\\[([\s\S]*?)\\\]/g, " $1 ")
    .replace(/\\\(([\s\S]*?)\\\)/g, " $1 ")
    .replace(/\$([^$\n]+)\$/g, " $1 ")
    // Common LaTeX commands: keep their readable arguments.
    .replace(
      /\\(?:text|textrm|textbf|textit|mathrm|mathbf|mathit|operatorname|overline|underline)\{([^{}]*)\}/g,
      " $1 "
    )
    .replace(/\\(?:frac|dfrac|tfrac)\{([^{}]*)\}\{([^{}]*)\}/g, " $1 $2 ")
    .replace(/\\sqrt(?:\[[^\]]*\])?\{([^{}]*)\}/g, " $1 ")
    // Remaining LaTeX commands and signs.
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/\\[,;:!]/g, " ")
    .replace(/[\\${}^_~]/g, " ")
    .replace(/[{}]/g, " ")
    // Remaining Markdown symbols.
    .replace(/[*#`]/g, " ")
    .replace(/(^|\s)-(\s|$)/g, "$1$2")
    // HTML entities and whitespace cleanup.
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
