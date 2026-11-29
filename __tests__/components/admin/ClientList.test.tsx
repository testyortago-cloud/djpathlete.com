// @vitest-environment jsdom
// components/admin/ClientList.tsx — the Clients / Leads switch on /admin/clients.
// A lead (no account yet) must never show in the Clients view, and a client never in Leads.

import { describe, it, expect } from "vitest"
import { render, screen, fireEvent, within } from "@testing-library/react"
import { ClientList } from "@/components/admin/ClientList"
import type { User } from "@/types/database"

function user(id: string, first: string, status: User["status"]): User {
  return {
    id,
    email: `${first.toLowerCase()}@example.com`,
    first_name: first,
    last_name: "Test",
    role: "client",
    status,
    created_at: "2026-11-01T00:00:00Z",
  } as User
}

const users = [
  user("1", "Alice", "active"),
  user("2", "Bruno", "inactive"),
  user("3", "Lena", "lead"),
  user("4", "Liam", "lead"),
  user("5", "Lara", "lead"),
]

const tab = (name: RegExp) => screen.getByRole("tab", { name })

describe("ClientList Clients / Leads switch", () => {
  it("opens on Clients and shows no leads", () => {
    render(<ClientList users={users} />)
    expect(tab(/clients/i)).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("Alice Test")).toBeInTheDocument()
    expect(screen.getByText("Bruno Test")).toBeInTheDocument()
    expect(screen.queryByText("Lena Test")).not.toBeInTheDocument()
    expect(within(tab(/clients/i)).getByText("2")).toBeInTheDocument()
    expect(within(tab(/leads/i)).getByText("3")).toBeInTheDocument()
  })

  it("Leads shows only leads, with an Invite button each", () => {
    render(<ClientList users={users} />)
    fireEvent.click(tab(/leads/i))
    expect(tab(/leads/i)).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("Lena Test")).toBeInTheDocument()
    expect(screen.queryByText("Alice Test")).not.toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: /invite/i })).toHaveLength(3)
    expect(window.location.search).toBe("?view=leads")
  })

  it("search counts matches in both views", () => {
    render(<ClientList users={users} />)
    fireEvent.change(screen.getByPlaceholderText(/search clients/i), { target: { value: "li" } })
    // "li" matches Alice among the clients and Liam among the leads.
    expect(within(tab(/clients/i)).getByText("1")).toBeInTheDocument()
    expect(within(tab(/leads/i)).getByText("1")).toBeInTheDocument()
  })
})
