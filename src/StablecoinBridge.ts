import { erc20Abi } from 'viem';
import { StablecoinBridgeV2ABI } from '@frankencoin/zchf';
import { ponder } from 'ponder:registry';
import { StablecoinBridgeEvent, StablecoinBridgeState } from 'ponder:schema';

ponder.on('StablecoinBridge:Mint', async ({event,context}) => {
 const bridge=event.log.address.toLowerCase() as `0x${string}`;
 const amount=event.args.amount;
 await context.db.insert(StablecoinBridgeEvent).values({id:event.id,chainId:1,bridge,kind:'Mint',account:event.args.target.toLowerCase() as `0x${string}`,sender:event.transaction.from.toLowerCase() as `0x${string}`,amount,decimals:18,issuanceDelta:amount,created:event.block.timestamp,blockNumber:event.block.number,blockHash:event.block.hash,txHash:event.transaction.hash,logIndex:event.log.logIndex});
 await context.db.insert(StablecoinBridgeState).values({bridge,minted:amount,grossMinted:amount,grossBurned:0n,credited:0n,paidOut:0n,count:1n,blockNumber:event.block.number,created:event.block.timestamp}).onConflictDoUpdate(s=>({minted:s.minted+amount,grossMinted:s.grossMinted+amount,count:s.count+1n,blockNumber:event.block.number,created:event.block.timestamp}));
});
ponder.on('StablecoinBridge:Burn', async ({event,context}) => {
 const bridge=event.log.address.toLowerCase() as `0x${string}`;
 const amount=event.args.amount;
 await context.db.insert(StablecoinBridgeEvent).values({id:event.id,chainId:1,bridge,kind:'Burn',account:event.args.zchfHolder.toLowerCase() as `0x${string}`,sender:event.transaction.from.toLowerCase() as `0x${string}`,amount,decimals:18,issuanceDelta:-amount,created:event.block.timestamp,blockNumber:event.block.number,blockHash:event.block.hash,txHash:event.transaction.hash,logIndex:event.log.logIndex});
 await context.db.insert(StablecoinBridgeState).values({bridge,minted:-amount,grossMinted:0n,grossBurned:amount,credited:0n,paidOut:0n,count:1n,blockNumber:event.block.number,created:event.block.timestamp}).onConflictDoUpdate(s=>({minted:s.minted-amount,grossBurned:s.grossBurned+amount,count:s.count+1n,blockNumber:event.block.number,created:event.block.timestamp}));
});
ponder.on('StablecoinBridge:Credit', async ({event,context}) => {
 const bridge=event.log.address.toLowerCase() as `0x${string}`;
 const amount=event.args.amount;
 const token=await context.client.readContract({address:bridge,abi:StablecoinBridgeV2ABI,functionName:'chf'});
 const decimals=await context.client.readContract({address:token,abi:erc20Abi,functionName:'decimals'});
 await context.db.insert(StablecoinBridgeEvent).values({id:event.id,chainId:1,bridge,kind:'Credit',account:event.args.target.toLowerCase() as `0x${string}`,sender:event.transaction.from.toLowerCase() as `0x${string}`,amount,decimals,issuanceDelta:0n,created:event.block.timestamp,blockNumber:event.block.number,blockHash:event.block.hash,txHash:event.transaction.hash,logIndex:event.log.logIndex});
 await context.db.insert(StablecoinBridgeState).values({bridge,minted:0n,grossMinted:0n,grossBurned:0n,credited:amount,paidOut:0n,count:1n,blockNumber:event.block.number,created:event.block.timestamp}).onConflictDoUpdate(s=>({credited:s.credited+amount,count:s.count+1n,blockNumber:event.block.number,created:event.block.timestamp}));
});
ponder.on('StablecoinBridge:Payout', async ({event,context}) => {
 const bridge=event.log.address.toLowerCase() as `0x${string}`;
 const amount=event.args.amount;
 const token=await context.client.readContract({address:bridge,abi:StablecoinBridgeV2ABI,functionName:'chf'});
 const decimals=await context.client.readContract({address:token,abi:erc20Abi,functionName:'decimals'});
 await context.db.insert(StablecoinBridgeEvent).values({id:event.id,chainId:1,bridge,kind:'Payout',account:event.args.target.toLowerCase() as `0x${string}`,sender:event.transaction.from.toLowerCase() as `0x${string}`,amount,decimals,issuanceDelta:0n,created:event.block.timestamp,blockNumber:event.block.number,blockHash:event.block.hash,txHash:event.transaction.hash,logIndex:event.log.logIndex});
 await context.db.insert(StablecoinBridgeState).values({bridge,minted:0n,grossMinted:0n,grossBurned:0n,credited:0n,paidOut:amount,count:1n,blockNumber:event.block.number,created:event.block.timestamp}).onConflictDoUpdate(s=>({paidOut:s.paidOut+amount,count:s.count+1n,blockNumber:event.block.number,created:event.block.timestamp}));
});
