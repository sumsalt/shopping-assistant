/**
 * GET 定时下单任务详情
 */

import { statusTaskHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default statusTaskHandler(timedOrderService)
