import { Pipe, PipeTransform } from '@angular/core';
import { formatPhone } from '../utils/phone';

/** {{ user.phone | phone }} → "0888 615 426" */
@Pipe({
  name: 'phone',
  standalone: true,
})
export class PhonePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return formatPhone(value);
  }
}