import Image from "next/image";
import type { ReactNode } from "react";
import type { WorkspaceReportBranding } from "@/lib/pdfReportTemplate";

type Props = {
  branding: WorkspaceReportBranding;
  title: string;
  details: string;
  generatedAt: ReactNode;
  className: string;
};

export default function WorkspaceReportPrintHeader({
  branding,
  title,
  details,
  generatedAt,
  className,
}: Props) {
  return (
    <header className={`${className} border-b-2 pb-3`} style={{ borderColor: branding.accentColor }}>
      <div className="flex items-center gap-4">
        {branding.logo && (
          <Image
            src={branding.logo.dataUrl}
            alt={`${branding.companyName} logo`}
            width={112}
            height={56}
            unoptimized
            className="h-14 w-28 object-contain"
          />
        )}
        <div>
          <h1 className="text-2xl font-bold" style={{ color: branding.primaryColor }}>
            {branding.companyName || "Deadline Monitor"}
          </h1>
        </div>
      </div>
      <h2 className="mt-3 text-lg font-bold" style={{ color: branding.accentColor }}>{title}</h2>
      <p>{details}</p>
      <p>Generated {generatedAt}</p>
    </header>
  );
}
