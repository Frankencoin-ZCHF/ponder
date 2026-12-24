import { createConfig, factory, mergeAbis } from 'ponder';
import { arbitrum, avalanche, base, gnosis, mainnet, optimism, polygon, sonic } from 'viem/chains';
import { erc20Abi } from 'viem';
import {
	BLOCKNUMBER,
	AmplifiedPositionABI,
	BridgeAccountingABI,
	BridgedVotesABI,
	CCIPAdminABI,
	CrossChainReferenceABI,
	EquityABI,
	FCSABI,
	FrankencoinABI,
	LeadrateV2ABI,
	MainnetVotesABI,
	MinterGovernanceABI,
	MintingHubV1ABI,
	MintingHubV2ABI,
	PositionRollerV2ABI,
	PositionV1ABI,
	PositionV2ABI,
	SavingsABI,
	SavingsV2ABI,
	StablecoinBridgeV2ABI,
	TransferReferenceABI,
	UniswapAmplifierABI,
} from '@frankencoin/zchf';
import { requireAddress } from './src/lib/Chain';

// ### CHAINS ###

// Settings differ per chain and are fixed here, not in the environment. Ponder's realtime sync ingests at most
// 50 blocks per poll, so `pollingInterval` has to stay below 50 block times or the chain falls behind permanently.
const chain = <const Id extends number>(id: Id, alchemyNetwork: string, pollingInterval: number, ethGetLogsBlockRange: number) => ({
	id,
	rpc: `https://${alchemyNetwork}.g.alchemy.com/v2/${process.env.ALCHEMY_RPC_KEY}`,
	maxRequestsPerSecond: 10,
	pollingInterval, // ms
	ethGetLogsBlockRange,
});

const chains = {
	[mainnet.name]: chain(mainnet.id, 'eth-mainnet', 12_000, 5000), // ~12s blocks, polled once per block
	[polygon.name]: chain(polygon.id, 'polygon-mainnet', 30_000, 5000), // ~2s blocks
	[arbitrum.name]: chain(arbitrum.id, 'arb-mainnet', 4_000, 10000), // ~250ms blocks
	[optimism.name]: chain(optimism.id, 'opt-mainnet', 30_000, 5000), // ~2s blocks
	[base.name]: chain(base.id, 'base-mainnet', 4_000, 10000), // ~250ms blocks
	[gnosis.name]: chain(gnosis.id, 'gnosis-mainnet', 30_000, 5000), // ~5s blocks
	[avalanche.name]: chain(avalanche.id, 'avax-mainnet', 30_000, 5000), // ~2s blocks
	[sonic.name]: chain(sonic.id, 'sonic-mainnet', 10_000, 5000), // ~500ms blocks
};

// ### DEPLOYMENTS ###

function startBlock(chainId: number, name: string): number {
	const block = (BLOCKNUMBER as unknown as Record<number, Partial<Record<string, number>>>)[chainId]?.[name];
	if (block === undefined) throw new Error(`No '${name}' start block on chain ${chainId}`);
	return block;
}

/** Address and start block of one deployment. `from` if the start block is filed under another name. */
const at = (chainId: number, name: string, from: string = name) => ({
	address: requireAddress(chainId, name),
	startBlock: startBlock(chainId, from),
});

/** Like `at`, for several contracts sharing one start block. */
const many = (chainId: number, names: string[], from: string) => ({
	address: names.map((name) => requireAddress(chainId, name)),
	startBlock: startBlock(chainId, from),
});

// Retired chains (Frankencoin-ZCHF/Frankencoin#141) are indexed up to a fixed block: their history is needed, the
// mainnet settlements deduct their profits. Every contract there needs the end block, otherwise the chain stays live.
// Ponder still requests a few blocks from their RPC on every start.
const retiredEndBlocks: Partial<Record<number, number>> = {
	[avalanche.id]: 103280636, // 2026-12-16
	[sonic.id]: 84188872, // 2026-12-16
};

/** One entry per sidechain. */
const sidechains = <T extends object>(entry: (chainId: number) => T) => {
	const bounded = (chainId: number) => ({ ...entry(chainId), endBlock: retiredEndBlocks[chainId] });

	return {
		[polygon.name]: bounded(polygon.id),
		[arbitrum.name]: bounded(arbitrum.id),
		[optimism.name]: bounded(optimism.id),
		[base.name]: bounded(base.id),
		[gnosis.name]: bounded(gnosis.id),
		[avalanche.name]: bounded(avalanche.id),
		[sonic.name]: bounded(sonic.id),
	};
};

// Stablecoin swap bridges. V1 emits no events and is indexed through its source stablecoin's transfers.
// Retired bridges are expired and stay commented out here and in `contracts`.
// Base "VCHF Bridge 2027" is a StablecoinBridgeD18: V1 style, no events.
// TODO: use addr[base.id].stablecoinBridgeVCHF and addr[base.id].vchfToken once @frankencoin/zchf 0.3.31 is published
// (merged in Frankencoin-ZCHF/FrankenCoin#136, not on npm yet).
const vchfBridgeBase = '0x543308f87694442e03e4C63b7A2F90e135d90998';
const vchfTokenBase = '0x1fcA74D9ef54a6AC80ffE7D3b14e76c4330Fd5D8';

const openPositionEventV1 = MintingHubV1ABI.find((a) => a.type === 'event' && a.name === 'PositionOpened');
if (openPositionEventV1 === undefined) throw new Error('openPositionEventV1 not found.');

const openPositionEventV2 = MintingHubV2ABI.find((a) => a.type === 'event' && a.name === 'PositionOpened');
if (openPositionEventV2 === undefined) throw new Error('openPositionEventV2 not found.');

const amplifiedPositionCreatedEvent = UniswapAmplifierABI.find((a) => a.type === 'event' && a.name === 'AmplifiedPositionCreated');
if (amplifiedPositionCreatedEvent === undefined) throw new Error('amplifiedPositionCreatedEvent not found.');

export default createConfig({
	chains,
	contracts: {
		// Minting, savings and roller contracts take one `chain` entry per deployment. Handlers are chain agnostic:
		// adding a chain means adding its entry here (addresses and start block from `@frankencoin/zchf`).

		// ### NATIVE CONTRACT ###
		Frankencoin: {
			abi: FrankencoinABI,
			chain: {
				[mainnet.name]: at(mainnet.id, 'frankencoin'),
				...sidechains((id) => at(id, 'ccipBridgedFrankencoin')),
			},
		},
		Equity: {
			abi: EquityABI,
			chain: { [mainnet.name]: at(mainnet.id, 'equity', 'frankencoin') },
		},
		// ERC-4626 vault wrapping Equity 1:1
		FCS: {
			abi: FCSABI,
			chain: { [mainnet.name]: at(mainnet.id, 'fcs') },
		},

		// ### MINTING ###
		MintingHubV1: {
			abi: MintingHubV1ABI,
			chain: { [mainnet.name]: at(mainnet.id, 'mintingHubV1') },
		},
		PositionV1: {
			abi: PositionV1ABI,
			chain: {
				[mainnet.name]: {
					address: factory({
						address: requireAddress(mainnet.id, 'mintingHubV1'),
						event: openPositionEventV1,
						parameter: 'position',
					}),
					startBlock: startBlock(mainnet.id, 'mintingHubV1'),
				},
			},
		},
		MintingHubV2: {
			abi: MintingHubV2ABI,
			chain: { [mainnet.name]: at(mainnet.id, 'mintingHubV2') },
		},
		PositionV2: {
			abi: PositionV2ABI,
			chain: {
				[mainnet.name]: {
					address: factory({
						address: requireAddress(mainnet.id, 'mintingHubV2'),
						event: openPositionEventV2,
						parameter: 'position',
					}),
					startBlock: startBlock(mainnet.id, 'mintingHubV2'),
				},
			},
		},
		SavingsV2: {
			abi: SavingsV2ABI,
			chain: { [mainnet.name]: at(mainnet.id, 'savingsV2', 'mintingHubV2') },
		},
		RollerV2: {
			abi: PositionRollerV2ABI,
			chain: { [mainnet.name]: at(mainnet.id, 'rollerV2', 'mintingHubV2') },
		},

		// ### SAVINGS ###
		// incl. SavingsV2, SavingsReferral and the bridged savings
		Leadrate: {
			abi: LeadrateV2ABI,
			chain: {
				[mainnet.name]: many(mainnet.id, ['savingsV2', 'savingsReferral'], 'mintingHubV2'),
				...sidechains((id) => many(id, ['ccipBridgedSavings'], 'ccipBridgedFrankencoin')),
			},
		},
		SavingsReferral: {
			abi: SavingsABI,
			chain: {
				[mainnet.name]: many(mainnet.id, ['savingsReferral'], 'savingsReferral'),
				...sidechains((id) => many(id, ['ccipBridgedSavings'], 'ccipBridgedSavings')),
			},
		},

		// ### GOVERNANCE ###
		MinterGovernance: {
			abi: MinterGovernanceABI,
			chain: {
				[mainnet.name]: at(mainnet.id, 'minterGovernance'),
				...sidechains((id) => at(id, 'minterGovernance')),
			},
		},
		// votes originate on mainnet (CCIPSender) and are received on the sidechains
		MainnetVotes: {
			abi: MainnetVotesABI,
			chain: { [mainnet.name]: at(mainnet.id, 'mainnetVotes') },
		},
		BridgedVotes: {
			abi: BridgedVotesABI,
			chain: sidechains((id) => at(id, 'bridgedVotes')),
		},

		// ### AMPLIFIER (mainnet + optimism) ###
		UniswapAmplifier: {
			abi: UniswapAmplifierABI,
			chain: {
				[mainnet.name]: at(mainnet.id, 'uniswapAmplifier'),
				[optimism.name]: at(optimism.id, 'uniswapAmplifier'),
			},
		},
		AmplifiedPosition: {
			// EIP-1167 clones, factory-discovered from UniswapAmplifier:AmplifiedPositionCreated
			abi: AmplifiedPositionABI,
			chain: {
				[mainnet.name]: {
					address: factory({
						address: requireAddress(mainnet.id, 'uniswapAmplifier'),
						event: amplifiedPositionCreatedEvent,
						parameter: 'position',
					}),
					startBlock: startBlock(mainnet.id, 'uniswapAmplifier'),
				},
				[optimism.name]: {
					address: factory({
						address: requireAddress(optimism.id, 'uniswapAmplifier'),
						event: amplifiedPositionCreatedEvent,
						parameter: 'position',
					}),
					startBlock: startBlock(optimism.id, 'uniswapAmplifier'),
				},
			},
		},

		// ### COMMON CONTRACTS ###
		ERC20: {
			abi: erc20Abi,
			chain: {
				[mainnet.name]: many(mainnet.id, ['frankencoin', 'equity', 'fcs'], 'frankencoin'),
				...sidechains((id) => many(id, ['ccipBridgedFrankencoin'], 'ccipBridgedFrankencoin')),
			},
		},

		// ### CROSS CHAIN SUPPORT ###
		CCIPAdmin: {
			abi: CCIPAdminABI,
			chain: {
				[mainnet.name]: at(mainnet.id, 'ccipAdmin'),
				...sidechains((id) => at(id, 'ccipAdmin', 'ccipBridgedFrankencoin')),
			},
		},
		CCIPBridgedAccounting: {
			abi: BridgeAccountingABI,
			chain: { [mainnet.name]: at(mainnet.id, 'ccipBridgeAccounting') },
		},

		// ### STABLECOIN SWAP BRIDGES ###
		// Source stablecoins of the V1 bridges: transfers into the bridge (mint) and out of it (burn).
		// Two entries because Ponder keeps only one filter per event and contract, a second one silently replaces the first.
		StablecoinBridgeV1In: {
			abi: erc20Abi,
			chain: {
				[base.name]: {
					address: vchfTokenBase,
					filter: { event: 'Transfer', args: { to: vchfBridgeBase } },
					startBlock: 52590207,
				},
				// retired: XCHF (expired 2024-10-26) and VCHF (expired 2026-04-15)
				// [mainnet.name]: {
				// 	address: [ADDRESS[mainnet.id].xchfToken, ADDRESS[mainnet.id].vchfToken],
				// 	filter: {
				// 		event: 'Transfer',
				// 		args: { to: [ADDRESS[mainnet.id].stablecoinBridgeXCHF, ADDRESS[mainnet.id].stablecoinBridgeVCHF] },
				// 	},
				// 	startBlock: 18451571,
				// },
			},
		},
		StablecoinBridgeV1Out: {
			abi: erc20Abi,
			chain: {
				[base.name]: {
					address: vchfTokenBase,
					filter: { event: 'Transfer', args: { from: vchfBridgeBase } },
					startBlock: 52590207,
				},
				// retired: XCHF (expired 2024-10-26) and VCHF (expired 2026-04-15)
				// [mainnet.name]: {
				// 	address: [ADDRESS[mainnet.id].xchfToken, ADDRESS[mainnet.id].vchfToken],
				// 	filter: {
				// 		event: 'Transfer',
				// 		args: { from: [ADDRESS[mainnet.id].stablecoinBridgeXCHF, ADDRESS[mainnet.id].stablecoinBridgeVCHF] },
				// 	},
				// 	startBlock: 18451571,
				// },
			},
		},
		StablecoinBridgeV2: {
			abi: StablecoinBridgeV2ABI,
			chain: { [mainnet.name]: { address: [requireAddress(mainnet.id, 'stablecoinBridgeCHFAU')], startBlock: 24842253 } },
		},

		TransferReference: {
			abi: mergeAbis([TransferReferenceABI, CrossChainReferenceABI]),
			chain: {
				[mainnet.name]: many(mainnet.id, ['transferReference'], 'transferReference'),
				...sidechains((id) => many(id, ['ccipBridgedFrankencoin'], 'ccipBridgedFrankencoin')),
			},
		},
	},
	blocks: {
		// State of open positions, see src/PositionSnapshot.ts. One entry per chain with minting.
		OpenPositions: {
			chain: {
				[mainnet.name]: {
					startBlock: 'latest',
					interval: 5, // ~1 minute
				},
			},
		},
	},
});
