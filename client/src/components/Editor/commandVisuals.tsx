import type { ReactNode } from 'react';
import Icon from '@ant-design/icons';
import {
  AimOutlined,
  ApartmentOutlined,
  ApiOutlined,
  BranchesOutlined,
  ChromeOutlined,
  ClockCircleOutlined,
  CodeOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  EditOutlined,
  ExportOutlined,
  FieldTimeOutlined,
  FileExcelOutlined,
  FileOutlined,
  FilePdfOutlined,
  FileZipOutlined,
  FormOutlined,
  DragOutlined,
  CopyOutlined,
  CameraOutlined,
  ControlOutlined,
  TableOutlined,
  FileTextOutlined,
  FolderOutlined,
  FunctionOutlined,
  GroupOutlined,
  ImportOutlined,
  MailOutlined,
  MessageOutlined,
  NodeIndexOutlined,
  PartitionOutlined,
  PlayCircleOutlined,
  OrderedListOutlined,
  ScanOutlined,
  ProfileOutlined,
  RetweetOutlined,
  SafetyOutlined,
  StepForwardOutlined,
  StopOutlined,
  TagOutlined,
  WarningOutlined,
  WindowsOutlined,
  CheckCircleOutlined,
  BugOutlined,
  ForkOutlined,
} from '@ant-design/icons';
import { COMMAND_DEFINITIONS, type ClauseName, type CommandCategory, type CommandName } from '@task1/shared';

export const CATEGORY_COLORS: Record<CommandCategory, { color: string; background: string }> = {
  Variables: { color: '#b45309', background: '#fffbeb' },
  Condition: { color: '#6d28d9', background: '#f3effe' },
  Loop: { color: '#be185d', background: '#fdf2f8' },
  'Flow Control': { color: '#4338ca', background: '#eef2ff' },
  'Error Handling': { color: '#b42318', background: '#fef3f2' },
  'Wait & Delay': { color: '#475467', background: '#f2f4f7' },
  'Messages & Logs': { color: '#0369a1', background: '#f0f9ff' },
  Web: { color: '#0e7490', background: '#ecfeff' },
  Desktop: { color: '#1d4ed8', background: '#eff6ff' },
  Data: { color: '#047857', background: '#ecfdf5' },
  'Files & Folders': { color: '#a16207', background: '#fefce8' },
  'Email & API': { color: '#c2410c', background: '#fff7ed' },
  'Scripts & Programs': { color: '#334155', background: '#f1f5f9' },
};

/** antd has no keyboard icon; a simple outline keyboard in the same style. */
function KeyboardSvg() {
  return (
    <svg viewBox="0 0 1024 1024" width="1em" height="1em" fill="currentColor" aria-hidden>
      <path d="M896 256H128a64 64 0 0 0-64 64v384a64 64 0 0 0 64 64h768a64 64 0 0 0 64-64V320a64 64 0 0 0-64-64zm0 448H128V320h768v384zM224 384h64v64h-64zm128 0h64v64h-64zm128 0h64v64h-64zm128 0h64v64h-64zm128 0h64v64h-64zM224 512h64v64h-64zm128 0h64v64h-64zm128 0h64v64h-64zm128 0h64v64h-64zm128 0h64v64h-64zM320 608h384v48H320z" />
    </svg>
  );
}
const KeyboardOutlined = () => <Icon component={KeyboardSvg} />;

const COMMAND_ICONS: Record<CommandName, ReactNode> = {
  comment: <MessageOutlined />,
  set: <TagOutlined />,
  log: <ProfileOutlined />,
  logtofile: <FileTextOutlined />,
  messagebox: <MessageOutlined />,
  delay: <ClockCircleOutlined />,
  input: <ImportOutlined />,
  output: <ExportOutlined />,
  step: <GroupOutlined />,
  if: <BranchesOutlined />,
  loop: <RetweetOutlined />,
  try: <SafetyOutlined />,
  break: <StopOutlined />,
  continue: <StepForwardOutlined />,
  throw: <WarningOutlined />,
  runtask: <PlayCircleOutlined />,
  queue: <OrderedListOutlined />,
  browser: <ChromeOutlined />,
  capture: <AimOutlined />,
  wait: <FieldTimeOutlined />,
  window: <WindowsOutlined />,
  desktop: <DesktopOutlined />,
  sendkeys: <KeyboardOutlined />,
  variable: <EditOutlined />,
  excel: <FileExcelOutlined />,
  xml: <ApartmentOutlined />,
  json: <PartitionOutlined />,
  csv: <TableOutlined />,
  pdf: <FilePdfOutlined />,
  prompt: <FormOutlined />,
  mouse: <DragOutlined />,
  clipboard: <CopyOutlined />,
  screenshot: <CameraOutlined />,
  ocr: <ScanOutlined />,
  zip: <FileZipOutlined />,
  process: <ControlOutlined />,
  javascript: <FunctionOutlined />,
  database: <DatabaseOutlined />,
  mail: <MailOutlined />,
  restapi: <ApiOutlined />,
  file: <FileOutlined />,
  folder: <FolderOutlined />,
  run: <CodeOutlined />,
};

const LABELS: Partial<Record<CommandName | ClauseName, string>> = {
  messagebox: 'Message box',
  runtask: 'Run task',
  restapi: 'REST API',
  json: 'JSON',
  pdf: 'PDF',
  csv: 'CSV',
  ocr: 'OCR',
  javascript: 'JavaScript',
  sendkeys: 'Send keys',
  // Desktop element interaction; the DSL keyword stays `desktop` because `capture` is the web command.
  desktop: 'Capture',
  logtofile: 'Log to file',
  elseif: 'Else if',
};

export function commandLabel(type: CommandName | ClauseName): string {
  return LABELS[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
}

export function commandIcon(type: CommandName): ReactNode {
  return COMMAND_ICONS[type] ?? <NodeIndexOutlined />;
}

const CLAUSE_ICONS: Record<ClauseName, ReactNode> = {
  elseif: <ForkOutlined />,
  else: <BranchesOutlined />,
  catch: <BugOutlined />,
  finally: <CheckCircleOutlined />,
};

/** Section of a block (else if, else, catch, finally), in the flow-control colors. */
export function ClauseIconTile({ type, size = 26 }: { type: ClauseName; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      // In the colors of their block: if (condition), try (error handling).
      style={{ width: size, height: size, borderRadius: 7, fontSize: size * 0.52, ...CATEGORY_COLORS[type === 'catch' || type === 'finally' ? 'Error Handling' : 'Condition'] }}
    >
      {CLAUSE_ICONS[type]}
    </span>
  );
}

export function commandColors(type: CommandName) {
  return CATEGORY_COLORS[COMMAND_DEFINITIONS[type].category];
}

interface CommandIconTileProps {
  type: CommandName;
  size?: number;
}

/** Small colored tile with the command's icon. */
export function CommandIconTile({ type, size = 26 }: CommandIconTileProps) {
  const colors = commandColors(type);
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: 7, fontSize: size * 0.52, ...colors }}
    >
      {commandIcon(type)}
    </span>
  );
}
