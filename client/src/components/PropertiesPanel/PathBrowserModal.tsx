import { useEffect, useState } from 'react';
import { Alert, Input, Modal } from 'antd';
import { FileOutlined, FolderOutlined } from '@ant-design/icons';
import { palette } from '@/theme/themeConfig';

interface PathBrowserModalProps {
  open: boolean;
  pathType: 'file' | 'folder';
  initialPath: string | undefined;
  onPick: (path: string) => void;
  onClose: () => void;
}

/**
 * Chooses a path on the machine where the task runs (the agent), not the browser's machine:
 * browsers never reveal full local paths, and the agent's disk is what matters at run time.
 * Listing the agent's file system arrives with agent connectivity (Phase 11); until then the
 * path is typed here.
 */
export function PathBrowserModal({ open, pathType, initialPath, onPick, onClose }: PathBrowserModalProps) {
  const [path, setPath] = useState('');

  useEffect(() => {
    if (open) setPath(initialPath ?? '');
  }, [open, initialPath]);

  const noun = pathType === 'file' ? 'file' : 'folder';

  return (
    <Modal
      open={open}
      title={`Choose a ${noun}`}
      okText="Use this path"
      okButtonProps={{ disabled: path.trim() === '' }}
      onOk={() => {
        onPick(path.trim());
        onClose();
      }}
      onCancel={onClose}
      destroyOnHidden
    >
      <Alert
        type="info"
        showIcon
        className="mb-4"
        message="Browsing the agent machine"
        description={`Tasks run on an agent, so ${noun}s are picked from the agent's disk. No agent is connected yet — enter the path below. The browser view appears here once an agent is online.`}
      />
      <Input
        autoFocus
        value={path}
        prefix={pathType === 'file' ? <FileOutlined style={{ color: palette.textSubtle }} /> : <FolderOutlined style={{ color: palette.textSubtle }} />}
        placeholder={pathType === 'file' ? 'C:\\Reports\\invoice.xlsx' : 'C:\\Reports'}
        onChange={(event) => setPath(event.target.value)}
        onPressEnter={() => {
          if (!path.trim()) return;
          onPick(path.trim());
          onClose();
        }}
      />
    </Modal>
  );
}
