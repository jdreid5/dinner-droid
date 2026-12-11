"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/app/context/AuthContext";
import { usePlanDraft } from "@/app/context/PlanDraftContext";
import { Button, Card, Input, PageContainer, SectionHeading } from "@/app/components/ui";
import { deleteAccount, getUserFacingErrorMessage } from "@/lib/api";
import { clearClientAccountData } from "@/lib/clearClientAccountData";

const REMOVED = [
	"Your sign-in and sessions",
	"Meal plans and the items in them",
	"Recipes you created, including their steps and ingredient lists",
	"Favourites",
	"Saved supermarket product choices",
	"Shopping-list progress stored in this browser",
];

export default function AccountSettings() {
	const router = useRouter();
	const { user, loading, clearLocalUser } = useAuth();
	const { clearDraft } = usePlanDraft();
	const [open, setOpen] = useState(false);
	const [confirmation, setConfirmation] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [deleted, setDeleted] = useState(false);
	const titleId = useId();
	const warningId = useId();
	const dialogRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const submittingRef = useRef(false);
	submittingRef.current = submitting;

	const closeDialog = useCallback(() => {
		if (submittingRef.current) return;
		setOpen(false);
		setConfirmation("");
		setError(null);
	}, []);

	useEffect(() => {
		if (deleted || loading || user) return;
		router.replace(`/login?next=${encodeURIComponent("/account")}`);
	}, [deleted, loading, user, router]);

	useEffect(() => {
		if (!open) return;
		const previouslyFocused = document.activeElement as HTMLElement | null;
		inputRef.current?.focus();

		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				closeDialog();
				return;
			}
			if (event.key !== "Tab") return;
			const root = dialogRef.current;
			if (!root) return;
			const focusable = [
				...root.querySelectorAll<HTMLElement>(
					'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
				),
			];
			if (focusable.length === 0) return;
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;
			if (event.shiftKey && (active === first || !root.contains(active))) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && active === last) {
				event.preventDefault();
				first.focus();
			}
		};

		document.addEventListener("keydown", onKeyDown);
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			document.body.style.overflow = previousOverflow;
			previouslyFocused?.focus();
		};
	}, [open, closeDialog]);

	const handleConfirm = async (event: React.FormEvent) => {
		event.preventDefault();
		if (confirmation !== "DELETE" || submitting) return;
		setError(null);
		setSubmitting(true);
		try {
			await deleteAccount();
			setDeleted(true);
			try {
				clearDraft();
				clearClientAccountData();
			} catch {
				// Browser storage can be blocked. The account is already deleted.
			}
			clearLocalUser();
			router.push("/");
			router.refresh();
		} catch (err) {
			setError(getUserFacingErrorMessage(err, "Failed to delete account"));
			setSubmitting(false);
		}
	};

	if (deleted) {
		return (
			<PageContainer className="max-w-xl">
				<p role="status" className="text-sm text-muted">
					Your account has been deleted. Taking you home…
				</p>
			</PageContainer>
		);
	}

	if (loading) {
		return (
			<PageContainer className="max-w-xl">
				<p className="text-sm text-muted">Loading account…</p>
			</PageContainer>
		);
	}

	if (!user) {
		return (
			<PageContainer className="max-w-xl">
				<p className="text-sm text-muted">Redirecting to log in…</p>
			</PageContainer>
		);
	}

	const confirmed = confirmation === "DELETE";

	return (
		<PageContainer className="max-w-xl">
			<header className="mb-8">
				<SectionHeading>Settings</SectionHeading>
				<h1 className="mt-1 text-3xl text-ink">Account</h1>
				<p className="mt-2 text-sm text-muted">Signed in as {user.email}</p>
			</header>

			<Card>
				<h2 className="text-lg font-semibold text-ink">Delete account</h2>
				<p className="mt-2 text-sm text-muted">
					Delete your account and everything stored with it. This cannot be undone.
				</p>
				<Button
					variant="danger"
					className="mt-4"
					onClick={() => setOpen(true)}
				>
					Delete account
				</Button>
			</Card>

			{open && (
				<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
					<button
						type="button"
						aria-label="Dismiss delete account dialog"
						className="absolute inset-0 bg-ink/40"
						onClick={closeDialog}
					/>
					<div
						ref={dialogRef}
						role="dialog"
						aria-modal="true"
						aria-labelledby={titleId}
						aria-describedby={warningId}
						className="relative z-10 w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-xl sm:p-6"
					>
						<h2 id={titleId} className="text-lg font-semibold text-ink">
							Delete your account?
						</h2>
						<div id={warningId} className="mt-3 text-sm text-ink">
							<p>This permanently deletes your Dinner Droid account. This cannot be undone.</p>
							<p className="mt-3 font-medium">We will remove:</p>
							<ul className="mt-2 list-disc space-y-1 pl-5">
								{REMOVED.map((item) => (
									<li key={item}>{item}</li>
								))}
							</ul>
						</div>

						<form onSubmit={handleConfirm} className="mt-5 flex flex-col gap-4">
							<label className="flex flex-col gap-1.5">
								<span className="text-sm font-medium text-ink">Type DELETE to confirm</span>
								<Input
									ref={inputRef}
									value={confirmation}
									onChange={(event) => setConfirmation(event.target.value)}
									autoComplete="off"
									autoCapitalize="off"
									spellCheck={false}
									disabled={submitting}
								/>
							</label>

							{error && (
								<p
									role="alert"
									className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900/50 dark:bg-red-900/30 dark:text-red-400"
								>
									{error}
								</p>
							)}

							<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
								<Button
									type="button"
									variant="outline"
									onClick={closeDialog}
									disabled={submitting}
								>
									Cancel
								</Button>
								<Button type="submit" variant="danger" disabled={!confirmed || submitting}>
									{submitting ? "Deleting account…" : "Delete account permanently"}
								</Button>
							</div>
						</form>
					</div>
				</div>
			)}
		</PageContainer>
	);
}
