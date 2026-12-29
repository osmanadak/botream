import type { ReactNode } from 'react';
import Icon from '@ant-design/icons';
import {
  AimOutlined,
  AlertOutlined,
  ApartmentOutlined,
  ApiOutlined,
  BarsOutlined,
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
  FileSearchOutlined,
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
  PauseCircleOutlined,
  CloseCircleOutlined,
  CaretRightOutlined,
  OrderedListOutlined,
  ScanOutlined,
  PictureOutlined,
  ClusterOutlined,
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
  RobotOutlined,
  SolutionOutlined,
  FontSizeOutlined,
  NumberOutlined,
  CheckSquareOutlined,
  UnorderedListOutlined,
  BookOutlined,
  CalendarOutlined,
  InsertRowBelowOutlined,
  RedoOutlined,
  SisternodeOutlined,
  TagsOutlined,
} from '@ant-design/icons';
import { COMMAND_DEFINITIONS, type ClauseName, type CommandCategory, type CommandName } from '@botream/shared';

/** Every category in the slate gray of the logo; the icon tells commands apart. */
const CATEGORY_COLOR = { color: '#33587c', background: '#e7eef6' };

export const CATEGORY_COLORS: Record<CommandCategory, { color: string; background: string }> = {
  Variables: CATEGORY_COLOR,
  Condition: CATEGORY_COLOR,
  Loop: CATEGORY_COLOR,
  'Flow Control': CATEGORY_COLOR,
  'Error Handling': CATEGORY_COLOR,
  'Wait & Delay': CATEGORY_COLOR,
  'Messages & Logs': CATEGORY_COLOR,
  Web: CATEGORY_COLOR,
  Desktop: CATEGORY_COLOR,
  SAP: CATEGORY_COLOR,
  Data: CATEGORY_COLOR,
  'Files & Folders': CATEGORY_COLOR,
  'Email & API': CATEGORY_COLOR,
  'Scripts & Programs': CATEGORY_COLOR,
  AI: CATEGORY_COLOR,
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
  switch: <SisternodeOutlined />,
  retry: <RedoOutlined />,
  onerror: <AlertOutlined />,
  break: <StopOutlined />,
  continue: <StepForwardOutlined />,
  throw: <WarningOutlined />,
  runtask: <PlayCircleOutlined />,
  stoptask: <CloseCircleOutlined />,
  pausetask: <PauseCircleOutlined />,
  resumetask: <CaretRightOutlined />,
  queue: <OrderedListOutlined />,
  humantask: <SolutionOutlined />,
  browser: <ChromeOutlined />,
  capture: <AimOutlined />,
  wait: <FieldTimeOutlined />,
  window: <WindowsOutlined />,
  desktop: <DesktopOutlined />,
  sendkeys: <KeyboardOutlined />,
  variable: <EditOutlined />,
  string: <FontSizeOutlined />,
  number: <NumberOutlined />,
  boolean: <CheckSquareOutlined />,
  list: <UnorderedListOutlined />,
  dictionary: <BookOutlined />,
  datetime: <CalendarOutlined />,
  datatable: <InsertRowBelowOutlined />,
  excel: <FileExcelOutlined />,
  xml: <ApartmentOutlined />,
  json: <PartitionOutlined />,
  csv: <TableOutlined />,
  pdf: <FilePdfOutlined />,
  document: <FileSearchOutlined />,
  prompt: <FormOutlined />,
  mouse: <DragOutlined />,
  clipboard: <CopyOutlined />,
  screenshot: <CameraOutlined />,
  ocr: <ScanOutlined />,
  image: <PictureOutlined />,
  sap: <ClusterOutlined />,
  zip: <FileZipOutlined />,
  process: <ControlOutlined />,
  javascript: <FunctionOutlined />,
  database: <DatabaseOutlined />,
  mail: <MailOutlined />,
  restapi: <ApiOutlined />,
  ai: <RobotOutlined />,
  file: <FileOutlined />,
  folder: <FolderOutlined />,
  run: <CodeOutlined />,
};

const LABELS: Partial<Record<CommandName | ClauseName, string>> = {
  messagebox: 'Message box',
  runtask: 'Run task',
  stoptask: 'Stop task',
  pausetask: 'Pause task',
  resumetask: 'Resume task',
  humantask: 'Human task',
  restapi: 'REST API',
  ai: 'AI',
  json: 'JSON',
  pdf: 'PDF',
  document: 'Document understanding',
  csv: 'CSV',
  ocr: 'OCR',
  sap: 'SAP',
  javascript: 'JavaScript',
  sendkeys: 'Send keys',
  // Desktop element interaction; the DSL keyword stays `desktop` because `capture` is the web command.
  desktop: 'Capture',
  logtofile: 'Log to file',
  datetime: 'Date & time',
  datatable: 'Data table',
  elseif: 'Else if',
  onerror: 'Task error handler',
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
  case: <TagsOutlined />,
  default: <BranchesOutlined />,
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

/** The task error handler stands out: it runs only when the task fails, outside the normal flow. */
export const ERROR_HANDLER_COLORS = { color: '#b42318', background: '#fef3f2' };

export function commandColors(type: CommandName) {
  return type === 'onerror' ? ERROR_HANDLER_COLORS : CATEGORY_COLORS[COMMAND_DEFINITIONS[type].category];
}

/** Extract data (`capture --action:extract`): rows read into a table, not one element captured. */
export const EXTRACT_DATA_ICON = <BarsOutlined />;

/** The icon a command shows instead of its type's, from its params (undefined: its type's). */
export function iconForParams(type: CommandName, params: Readonly<Record<string, string | undefined>> | undefined): ReactNode | undefined {
  return type === 'capture' && params?.action === 'extract' ? EXTRACT_DATA_ICON : undefined;
}

interface CommandIconTileProps {
  type: CommandName;
  size?: number;
  /** Instead of the command's own icon (e.g. {@link EXTRACT_DATA_ICON}). */
  icon?: ReactNode;
}

/** Small colored tile with the command's icon. */
export function CommandIconTile({ type, size = 26, icon }: CommandIconTileProps) {
  const colors = commandColors(type);
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: 7, fontSize: size * 0.52, ...colors }}
    >
      {icon ?? commandIcon(type)}
    </span>
  );
}
