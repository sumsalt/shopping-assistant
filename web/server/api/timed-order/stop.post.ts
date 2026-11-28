/**
 * POST 停止定时下单任务
 */

import { stopTaskHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default stopTaskHandler(timedOrderService)
