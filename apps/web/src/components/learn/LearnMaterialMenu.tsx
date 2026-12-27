import { T } from "gt-react";
import { BookOpenIcon, FileIcon } from "lucide-react";
import { type ReactElement, useRef } from "react";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "../ui/menu";

export function LearnMaterialMenu({
  trigger,
  onFiles,
  onCourses,
}: {
  trigger: ReactElement;
  onFiles: (files: File[]) => void;
  onCourses: () => void;
}) {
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
        <MenuTrigger render={trigger} />
        <MenuPopup align="start" finalFocus={false}>
          <MenuItem onClick={() => files.current?.click()}>
            <FileIcon />
            <T>Files...</T>
          </MenuItem>
          <MenuItem onClick={onCourses}>
            <BookOpenIcon />
            <T>Past courses...</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}
