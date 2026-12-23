const UK_TIME_ZONE = "Europe/London";

function ukDateParts(iso: string) {
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone: UK_TIME_ZONE,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).formatToParts(new Date(iso));
	const value = (type: Intl.DateTimeFormatPartTypes) =>
		parts.find((part) => part.type === type)?.value ?? "";
	return { year: value("year"), month: value("month"), day: value("day") };
}

/** Heading text for a plan start, always in UK time on the server and in the browser. */
export function formatPlanDate(iso: string): string {
	return new Date(iso).toLocaleDateString("en-GB", {
		timeZone: UK_TIME_ZONE,
		weekday: "long",
		day: "numeric",
		month: "long",
		year: "numeric",
	});
}

/** `YYYY-MM-DD` for a date input, matching the UK calendar day of the heading. */
export function planDateInputValue(iso: string): string {
	const { year, month, day } = ukDateParts(iso);
	return `${year}-${month}-${day}`;
}
