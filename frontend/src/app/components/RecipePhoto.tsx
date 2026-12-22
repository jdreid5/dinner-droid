"use client";

import { useEffect, useState } from "react";

type RecipePhotoProps = {
	src?: string | null;
	alt: string;
	className?: string;
	fallbackClassName?: string;
	fallbackLabel?: string;
};

export default function RecipePhoto({
	src,
	alt,
	className,
	fallbackClassName,
	fallbackLabel = "No photo",
}: RecipePhotoProps) {
	const trimmed = src?.trim() ?? "";
	const [failed, setFailed] = useState(false);

	useEffect(() => {
		setFailed(false);
	}, [trimmed]);

	if (!trimmed || failed) {
		return (
			<div
				role="img"
				aria-label={fallbackLabel}
				className={
					fallbackClassName ??
					"flex aspect-[4/3] w-full items-center justify-center rounded-xl border border-border bg-surface text-sm text-muted"
				}
			>
				{fallbackLabel}
			</div>
		);
	}

	return <img src={trimmed} alt={alt} className={className} onError={() => setFailed(true)} />;
}
