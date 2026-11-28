/**
 * GET 定时下单任务列表
 */

import { listTaskHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default listTaskHandler(timedOrderService)
