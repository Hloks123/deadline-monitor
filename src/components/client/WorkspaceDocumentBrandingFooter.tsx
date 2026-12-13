import Image from "next/image";
import type { WorkspacePreparerSettings } from "@/lib/pdfReportTemplate";

type Props = {
  className: string;
  workspaceId: string;
  preparer?: WorkspacePreparerSettings | null;
};

export default function WorkspaceDocumentBrandingFooter({
  className,
  workspaceId,
  preparer,
}: Props) {
  return (
    <footer className={`${className} workspace-document-branding-footer`}>
      <div className="workspace-document-preparer">
        {preparer?.name.trim() && (
          <>
            {preparer.hasLogo && (
              <Image
                src={`/api/reports/branding?workspace=${encodeURIComponent(workspaceId)}&asset=preparer`}
                alt=""
                width={64}
                height={24}
                unoptimized
                className="max-h-8 max-w-16 object-contain"
              />
            )}
            <span>Prepared by {preparer.name}</span>
          </>
        )}
      </div>
      <div className="workspace-document-deadline-brand">
        <span>Deadline Monitor</span>
        <Image
          src="/deadline-monitor-logo.png"
          alt="Deadline Monitor"
          width={48}
          height={17}
          className="max-h-4 w-auto object-contain"
        />
      </div>
    </footer>
  );
}
