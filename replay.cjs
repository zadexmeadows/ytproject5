const { Queue } = require('bullmq');
async function main(){
  const q = new Queue('capture-journal',{connection:{url:process.env.REDIS_URL}});
  try {
    const failed=await q.getFailed(0,49);
    for (const job of failed) await job.retry('failed',{resetAttemptsMade:true});
    console.log('Requeued',failed.length,'batches');
  } finally {await q.close()}
}
main().catch(error=>{console.error(error.message);process.exitCode=1});
