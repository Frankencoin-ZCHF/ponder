// Yearly earnings, balance and value of one FPS/FCS holder, from the stored checkpoints.

export interface Checkpoint {
	balance: bigint;
	index: bigint;
	earnedScaled: bigint;
}

export interface YearEnd {
	year: number;
	/** earnings index and price at the end of the year, or now for the running year */
	index: bigint;
	price: bigint;
	/** last checkpoint of each token up to then */
	checkpoints: (Checkpoint | undefined)[];
}

export interface ReportRow {
	year: number;
	earnings: bigint;
	balance: bigint;
	value: bigint;
}

const SCALE = 10n ** 18n;

/** `years` must be consecutive and ascending, starting with or before the first transfer. */
export function buildYearlyReport(years: YearEnd[]): ReportRow[] {
	const rows: ReportRow[] = [];
	let previous = 0n;

	for (const { year, index, price, checkpoints } of years) {
		let earned = 0n;
		let balance = 0n;

		for (const c of checkpoints) {
			if (!c) continue;
			earned += c.earnedScaled + c.balance * (index - c.index);
			balance += c.balance;
		}

		const row = { year, earnings: (earned - previous) / SCALE, balance, value: (balance * price) / SCALE };
		previous = earned;
		if (row.earnings !== 0n || row.balance !== 0n) rows.push(row);
	}

	return rows.reverse();
}
