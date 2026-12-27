import { T } from "gt-react";
import { BookOpenIcon, FileIcon, GlobeIcon } from "lucide-react";
import { type ReactElement, useRef, useState } from "react";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";
import { LearnPageDialog } from "./LearnPageDialog";

export function LearnMaterialMenu({
  trigger,
  onFiles,
  onPage,
  returnFocus,
  onCourses,
}: {
  trigger: ReactElement;
  onFiles: (files: File[]) => void;
  onPage: ((url: URL) => void) | undefined;
  returnFocus?: () => void;
  onCourses: () => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const files = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        type="file"
        multiple
        hidden
        ref={files}
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <Menu>
        <MenuTrigger ref={triggerRef} render={trigger} />
        <MenuPopup align="start" finalFocus={false}>
          <MenuItem onClick={() => files.current?.click()}>
            <FileIcon />
            <T>Files...</T>
          </MenuItem>
          {onPage && (
            <MenuItem onClick={() => setOpen(true)}>
              <GlobeIcon />
              <T>Web page...</T>
            </MenuItem>
          )}
          <MenuItem onClick={onCourses}>
            <BookOpenIcon />
            <T>Past courses...</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
      {open && onPage && (
        <LearnPageDialog
          add={onPage}
          close={() => {
            setOpen(false);
            if (returnFocus) returnFocus();
            else triggerRef.current?.focus();
          }}
        />
      )}
    </>
  );
}
