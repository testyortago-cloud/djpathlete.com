// app/(admin)/admin/study/layout.tsx — room under the last row of every Study page. Below lg the admin layout leaves
// none, and the floating Messages button would lie over that row's buttons. Not on paper: the print pages are under it.
export default function StudyLayout({ children }: { children: React.ReactNode }) {
  return <div className="pb-24 lg:pb-0 print:pb-0">{children}</div>
}
