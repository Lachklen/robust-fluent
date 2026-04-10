import * as vscode from 'vscode'
import * as path from 'path'

function deriveDefaultFtlPath(sourceFilePath: string, workspaceRoot: string, localeRootPath: string): string {
  const relativePath = path.relative(workspaceRoot, sourceFilePath)
  const parts = relativePath.split(path.sep)

  let ftlRelativePath: string

  const resourcesIdx = parts.findIndex(p => p.toLowerCase() === 'resources')
  if (resourcesIdx >= 0 && parts[resourcesIdx + 1]?.toLowerCase() === 'prototypes') {
    // Drop Resources/, keep Prototypes/ and the rest, lowercase, change extension
    const remainingParts = parts.slice(resourcesIdx + 1)
    ftlRelativePath = remainingParts
      .map(p => p.toLowerCase())
      .join('/')
    ftlRelativePath = ftlRelativePath.replace(/\.(yml|yaml|cs|xaml)$/i, '.ftl')
  } else {
    // For C# files or other locations, use the relative path lowercased
    // Map "Content.Server/" -> "content/server/", "Content.Client/" -> "content/client/", etc.
    ftlRelativePath = parts
      .map(p => p.toLowerCase())
      .join('/')
      .replace(/\.(yml|yaml|cs|xaml(\.cs)?)$/i, '.ftl')

    // Handle dotted project folder names like Content.Server -> content/server
    ftlRelativePath = ftlRelativePath.replace(/^([^/]+)/, (match) => match.replace(/\./g, '/'))
  }

  return path.join(localeRootPath, '*LANG*', ftlRelativePath).replace(/\\/g, '/')
}

async function extractToLocalization() {
  const editor = vscode.window.activeTextEditor
  if (!editor) return

  const selection = editor.selection
  if (selection.isEmpty) {
    vscode.window.showErrorMessage('No text selected')
    return
  }

  const selectedText = editor.document.getText(selection)
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0]
  if (!workspaceFolder) {
    vscode.window.showErrorMessage('No workspace folder open')
    return
  }

  const config = vscode.workspace.getConfiguration('vscodeFluent')
  const localeRootPath = config.get<string>('localeRootPath') || 'Resources/Locale/'
  const altLocaleRootPath = config.get<string>('alternativeLocaleRootPath') || ''
  const languages = config.get<string[]>('localeLanguages') || ['en-US', 'ru-RU']
  const replacementTemplate = config.get<string>('replacementTemplate') || 'Loc.GetString("$1")'

  const workspaceRoot = workspaceFolder.uri.fsPath
  const sourceFilePath = editor.document.uri.fsPath

  const defaultFtlPath = deriveDefaultFtlPath(sourceFilePath, workspaceRoot, localeRootPath)

  const ftlPath = await vscode.window.showInputBox({
    prompt: 'FTL file path (use *LANG* as language placeholder)',
    value: defaultFtlPath,
    valueSelection: [0, defaultFtlPath.length],
  })
  if (ftlPath === undefined) return

  // Strip quotes from selected text if present
  const cleanText = selectedText
    .replace(/^['"`]/, '')
    .replace(/['"`]$/, '')

  // Generate default message ID from the text
  const defaultId = cleanText
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .substring(0, 60)

  const messageId = await vscode.window.showInputBox({
    prompt: 'Message ID (kebab-case)',
    value: defaultId,
    valueSelection: [0, defaultId.length],
  })
  if (messageId === undefined || messageId === '') {
    vscode.window.showErrorMessage('Message ID is required')
    return
  }

  // Create FTL files for each language
  for (const lang of languages) {
    const langFtlPath = ftlPath.replace('*LANG*', lang)
    const fullPath = path.join(workspaceRoot, langFtlPath)
    await writeEntryToFtlFile(fullPath, messageId, cleanText)
  }

  // Also create in alternative locale path if configured
  if (altLocaleRootPath) {
    for (const lang of languages) {
      const altFtlPath = ftlPath.replace(localeRootPath, altLocaleRootPath).replace('*LANG*', lang)
      const fullPath = path.join(workspaceRoot, altFtlPath)
      await writeEntryToFtlFile(fullPath, messageId, cleanText)
    }
  }

  // Replace selected text in source file
  const sourceFileExt = path.extname(sourceFilePath).toLowerCase()
  let replacement: string

  if (sourceFileExt === '.cs') {
    const hasQuotes = selectedText.match(/^['"`].*['"`]$/s)
    if (hasQuotes) {
      replacement = replacementTemplate.replace('$1', messageId)
    } else {
      replacement = messageId
    }
  } else if (sourceFileExt === '.yml' || sourceFileExt === '.yaml') {
    replacement = messageId
  } else if (sourceFileExt === '.xaml') {
    replacement = messageId
  } else {
    replacement = replacementTemplate.replace('$1', messageId)
  }

  const edit = new vscode.WorkspaceEdit()
  edit.replace(editor.document.uri, selection, replacement)
  await vscode.workspace.applyEdit(edit)
  await editor.document.save()

  vscode.window.showInformationMessage(
    `Created localization entry "${messageId}" in ${languages.length} language(s)`
  )
}

async function writeEntryToFtlFile(fullPath: string, messageId: string, cleanText: string): Promise<void> {
  const dir = path.dirname(fullPath)
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(dir))

  let existingContent = ''
  try {
    const fileContent = await vscode.workspace.fs.readFile(vscode.Uri.file(fullPath))
    existingContent = Buffer.from(fileContent).toString('utf-8')
  } catch {
    // File doesn't exist, will create new
  }

  const newEntry = `${messageId} = ${cleanText}`
  const newContent = existingContent
    ? existingContent.trimEnd() + '\n\n' + newEntry + '\n'
    : newEntry + '\n'

  await vscode.workspace.fs.writeFile(
    vscode.Uri.file(fullPath),
    Buffer.from(newContent, 'utf-8')
  )
}

export function registerExtractToLocalization(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('vscodeFluent.extractToLocalization', extractToLocalization)
  )
}
