// app/(admin)/admin/study/layout.tsx — room under the last row of every Study page. The floating Messages button lies
// over that row's buttons at every width (bottom-20 on a phone, bottom-4 from lg). Not on paper: the print pages are
// under it.
export default function StudyLayout({ children }: { children: React.ReactNode }) {
  return <div className="pb-24 print:pb-0">{children}</div>
}
